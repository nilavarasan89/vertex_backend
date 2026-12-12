import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { authenticateToken } from "../middlewares/auth.middleware";
import { requireAdmin, requirePermission, requireRole, requireSuperAdmin } from "../middlewares/role.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import { AdminActor, AdminService } from "../services/admin.service";
import { AdminOpsService } from "../services/admin-ops.service";
import { SseTicketService } from "../services/sse-ticket.service";
import { PresenceService } from "../services/presence.service";
import { adminEventsBus, AdminDomainEvent } from "../services/admin-events.service";
import {
  getPermissionsForRole,
  isAdminRole,
  normalizeAdminRole,
  resolveEffectivePermissions,
} from "../config/admin-rbac";
import { prisma } from "../lib/prisma";

export const adminRouter = Router();

async function getLiveSsePermissions(userId: string): Promise<{ dashboard: boolean; users: boolean }> {
  try {
    const activeUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        role: true,
        useCustomPermissions: true,
        customPermissions: true,
      },
    });
    if (!activeUser || !activeUser.isActive || !isAdminRole(activeUser.role)) {
      return { dashboard: false, users: false };
    }
    const effective = resolveEffectivePermissions(
      activeUser.role,
      activeUser.useCustomPermissions,
      activeUser.customPermissions
    );
    return {
      dashboard: effective.includes("DASHBOARD_VIEW"),
      users: effective.includes("USERS_VIEW"),
    };
  } catch {
    // Fail closed on database errors
    return { dashboard: false, users: false };
  }
}

async function hasLiveSseDashboardAccess(userId: string): Promise<boolean> {
  const perms = await getLiveSsePermissions(userId);
  return perms.dashboard;
}

// ==============================================================================
// REAL-TIME SSE STREAM (Single-use short-lived ticket auth; no JWT in URL)
// ==============================================================================
adminRouter.get("/stream", async (req: Request, res: Response) => {
  const ticket = typeof req.query.ticket === "string" ? req.query.ticket.trim() : "";
  const record = await SseTicketService.consumeTicket(ticket);

  if (!record) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Invalid, expired, or already-used SSE stream ticket",
    });
    return;
  }

  const authorized = await hasLiveSseDashboardAccess(record.userId);
  if (!authorized) {
    res.status(403).json({
      error: "Forbidden",
      message: "Administrator privileges required for SSE stream",
    });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  let closed = false;
  let timer: NodeJS.Timeout | null = null;
  let keepaliveTimer: NodeJS.Timeout | null = null;
  let debounceTimer: NodeJS.Timeout | null = null;

  const cleanup = () => {
    closed = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    adminEventsBus.off("domain-event", onDomainEvent);
  };

  const closeWithAuthError = () => {
    if (closed) return;
    cleanup();
    if (!res.writableEnded) {
      res.write(
        `event: error\ndata: ${JSON.stringify({
          error: "Forbidden",
          message: "Administrator SSE access revoked",
        })}\n\n`
      );
      res.end();
    }
  };

  const sendSnapshot = async (skipInitialRevalidate = false, triggerEvent?: AdminDomainEvent) => {
    if (closed) return;
    const livePerms = await getLiveSsePermissions(record.userId);
    if (!skipInitialRevalidate && !livePerms.dashboard) {
      closeWithAuthError();
      return;
    }
    try {
      const [overview, health, presence] = await Promise.all([
        AdminService.getDashboardOverview({ days: 30 }),
        AdminOpsService.getSystemHealth(),
        livePerms.users ? PresenceService.getPresenceSnapshot(30) : Promise.resolve(undefined),
      ]);
      if (!closed && !res.writableEnded) {
        res.write(
          `event: snapshot\ndata: ${JSON.stringify({
            overview,
            health,
            ...(presence ? { presence } : {}),
            ...(triggerEvent ? { triggerEvent } : {}),
          })}\n\n`
        );
      }
    } catch {
      // Ignore transient snapshot query errors while auth remains valid
    }
  };

  const onDomainEvent = (event: AdminDomainEvent) => {
    if (closed) return;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void sendSnapshot(false, event);
    }, 400);
    debounceTimer.unref?.();
  };

  await sendSnapshot(true);
  if (closed) return;

  adminEventsBus.on("domain-event", onDomainEvent);

  const intervalMs =
    typeof req.app?.locals?.sseSnapshotIntervalMs === "number"
      ? Math.max(20, req.app.locals.sseSnapshotIntervalMs)
      : 15000;
  timer = setInterval(() => {
    void sendSnapshot(false);
  }, intervalMs);
  timer.unref?.();

  keepaliveTimer = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(": keepalive\n\n");
    }
  }, 25000);
  keepaliveTimer.unref?.();

  req.on("close", () => {
    cleanup();
  });

  res.on("close", () => {
    cleanup();
    if (!res.writableEnded) {
      res.end();
    }
  });
});

// Every other /api/admin/* route requires valid JWT AND an authorized Admin role
adminRouter.use(authenticateToken);
adminRouter.use(requireAdmin);

function getActor(req: Request): AdminActor {
  return {
    id: req.user!.id,
    email: req.user!.email,
    role: req.user!.role,
    ipAddress: req.ip,
    userAgent: req.get("user-agent"),
  };
}

function getParamId(req: Request, key = "id"): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

function parsePagination(req: Request) {
  const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || "20"), 10) || 20));
  return { page, limit };
}

// Validation schemas
const userStatusSchema = z.object({
  isActive: z.boolean(),
  reason: z.string().max(300).optional(),
});

const userRoleSchema = z.object({
  role: z.string().min(2).max(40),
});

const createAdminSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  role: z.enum(["ADMIN", "OPERATIONS_ADMIN", "FINANCE_ADMIN", "SUPPORT_ADMIN"]),
  permissions: z.array(z.string().min(2).max(64)).optional(),
});

const updateAdminPermissionsSchema = z.object({
  permissions: z.array(z.string().min(2).max(64)),
  useCustomPermissions: z.boolean().optional(),
});

const updateAdminDetailsSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
});

const manageSubscriptionSchema = z.object({
  storagePlan: z.enum(["FREE", "SUBSCRIPTION"]),
  subscriptionStatus: z.enum(["FREE", "ACTIVE", "CANCELLED", "EXPIRED"]),
  durationDays: z.number().int().positive().max(3650).optional(),
  reason: z.string().trim().min(3).max(300),
});

const announcementUpdateSchema = z.object({
  title: z.string().min(2).max(160).optional(),
  message: z.string().min(2).max(4000).optional(),
  category: z.enum(["GENERAL", "MAINTENANCE", "FEATURE", "SECURITY"]).optional(),
  severity: z.enum(["INFO", "WARNING", "CRITICAL"]).optional(),
  status: z.enum(["DRAFT", "SCHEDULED", "PUBLISHED", "ARCHIVED"]).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
});

const systemSettingsUpdateSchema = z.object({
  maintenanceBannerEnabled: z.boolean().optional(),
  maintenanceMessage: z.string().max(500).optional(),
});

const deletionActionSchema = z.object({
  action: z.enum(["APPROVE_DEACTIVATE", "CLEAR_REQUEST"]),
});

const refundSchema = z.object({
  amountPaise: z.number().int().positive().optional(),
  reason: z.string().min(3).max(300),
});

const aiAccessSchema = z.object({
  resetTodayQuota: z.boolean().optional(),
  revokeCloudAiConsent: z.boolean().optional(),
});

const announcementCreateSchema = z.object({
  title: z.string().min(2).max(160),
  message: z.string().min(2).max(4000),
  category: z.enum(["GENERAL", "MAINTENANCE", "FEATURE", "SECURITY"]).optional(),
  severity: z.enum(["INFO", "WARNING", "CRITICAL"]).optional(),
  status: z.enum(["DRAFT", "SCHEDULED", "PUBLISHED"]).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
});

const ticketUpdateSchema = z.object({
  status: z.enum(["OPEN", "IN_PROGRESS", "WAITING_USER", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assignedAdminId: z.string().uuid().nullable().optional(),
});

const ticketReplySchema = z.object({
  message: z.string().min(1).max(4000),
  isInternalNote: z.boolean().optional(),
});

const updateEmailSchema = z.object({
  newEmail: z.string().email(),
  currentPassword: z.string().min(1),
});

const updatePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

// ==============================================================================
// 1. ADMIN SESSION & PERMISSIONS
// ==============================================================================
adminRouter.get("/auth/me", (req: Request, res: Response) => {
  res.json({
    data: {
      id: req.user!.id,
      email: req.user!.email,
      role: req.user!.role,
      canonicalRole: normalizeAdminRole(req.user!.role),
      permissions:
        req.user!.effectivePermissions ?? [...getPermissionsForRole(req.user!.role)],
    },
  });
});

// ==============================================================================
// 2. DASHBOARD OVERVIEW & SINGLE-USE SSE STREAM TICKET
// ==============================================================================
adminRouter.post(
  "/stream-ticket",
  requirePermission("DASHBOARD_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const issued = await SseTicketService.issueTicket({
        userId: req.user!.id,
        email: req.user!.email,
        role: req.user!.role,
        effectivePermissions:
          req.user!.effectivePermissions ?? [...getPermissionsForRole(req.user!.role)],
      });
      res.status(201).json({ data: issued });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/dashboard",
  requirePermission("DASHBOARD_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const days = req.query.days ? Number.parseInt(String(req.query.days), 10) : 30;
      const startDate = typeof req.query.startDate === "string" ? req.query.startDate : undefined;
      const endDate = typeof req.query.endDate === "string" ? req.query.endDate : undefined;
      const data = await AdminService.getDashboardOverview({ days, startDate, endDate });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/presence",
  requirePermission("USERS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const limit = req.query.limit
        ? Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit), 10) || 50))
        : 50;
      const data = await PresenceService.getPresenceSnapshot(limit);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 3. USER MANAGEMENT
// ==============================================================================
adminRouter.get(
  "/users",
  requirePermission("USERS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePagination(req);
      const data = await AdminService.listUsers({
        page,
        limit,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        role: typeof req.query.role === "string" ? req.query.role : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/users/:id",
  requirePermission("USERS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.getUserDetails(getParamId(req));
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/users/:id/status",
  requirePermission("USERS_MANAGE"),
  validateBody(userStatusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateUserStatus(getActor(req), getParamId(req), req.body);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/users/:id/role",
  requireSuperAdmin,
  validateBody(userRoleSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateUserRole(getActor(req), getParamId(req), req.body.role);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/admins",
  requirePermission("ROLES_VIEW"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.listAdmins();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/administrators",
  requirePermission("ROLES_VIEW"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.listAdmins();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/admins",
  requireSuperAdmin,
  requirePermission("ROLES_MANAGE"),
  validateBody(createAdminSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.createAdmin(getActor(req), req.body);
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/admins/:id",
  requireSuperAdmin,
  requirePermission("ROLES_MANAGE"),
  validateBody(updateAdminDetailsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateAdminDetails(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/admins/:id/permissions",
  requireSuperAdmin,
  requirePermission("ROLES_MANAGE"),
  validateBody(updateAdminPermissionsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateAdminPermissions(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/users/:id/deletion-request",
  requirePermission("USERS_MANAGE"),
  validateBody(deletionActionSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.handleDeletionRequest(
        getActor(req),
        getParamId(req),
        req.body.action
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 4. ROLES & PERMISSIONS
// ==============================================================================
adminRouter.get(
  "/roles",
  requirePermission("ROLES_VIEW"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.getRolesMatrix();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 5. SUBSCRIPTIONS & PAYMENTS (RAZORPAY)
// ==============================================================================
adminRouter.get(
  "/subscriptions",
  requirePermission("SUBSCRIPTIONS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePagination(req);
      const data = await AdminService.getSubscriptions({
        page,
        limit,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        planId: typeof req.query.planId === "string" ? req.query.planId : undefined,
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/subscriptions/users/:id",
  requirePermission("SUBSCRIPTIONS_MANAGE"),
  validateBody(manageSubscriptionSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateUserSubscription(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/payments",
  requirePermission("PAYMENTS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePagination(req);
      const data = await AdminService.getPayments({
        page,
        limit,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/payments/:id/refund",
  requirePermission("PAYMENTS_REFUND"),
  validateBody(refundSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.refundPayment(getActor(req), getParamId(req), req.body);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 6. AI MANAGEMENT (OLLAMA / QWEN)
// ==============================================================================
adminRouter.get(
  "/ai",
  requirePermission("AI_VIEW"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.getAiManagement();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/ai/users/:id",
  requirePermission("AI_MANAGE"),
  validateBody(aiAccessSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.updateUserAiQuotaOrConsent(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 7. DOCUMENT ANALYTICS & STORAGE
// ==============================================================================
adminRouter.get(
  "/documents/analytics",
  requirePermission("DOCUMENTS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const days = req.query.days ? Number.parseInt(String(req.query.days), 10) : 30;
      const data = await AdminOpsService.getDocumentAnalytics(days);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/analytics",
  requireRole("ADMIN", "SUPER_ADMIN"),
  requirePermission("DASHBOARD_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const days = req.query.days ? Number.parseInt(String(req.query.days), 10) : 30;
      const [overview, documents] = await Promise.all([
        AdminService.getDashboardOverview({ days }),
        AdminOpsService.getDocumentAnalytics(days),
      ]);
      res.json({
        data: {
          generatedAt: new Date().toISOString(),
          rangeDays: days,
          kpis: overview.kpis,
          timeSeries: overview.charts.timeSeries,
          operationsByTool: documents.operationsByTool,
          aiJobsByType: documents.aiJobsByType,
          dailyTrend: documents.dailyTrend,
          recentAdminActivity: overview.recentActivity,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/storage",
  requirePermission("STORAGE_VIEW"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.getStorageOverview();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 8. NOTIFICATIONS & ANNOUNCEMENTS
// ==============================================================================
adminRouter.get(
  "/notifications",
  requirePermission("NOTIFICATIONS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const items = await AdminOpsService.listAnnouncements(status);
      res.json({ data: { items } });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/notifications",
  requirePermission("NOTIFICATIONS_MANAGE"),
  validateBody(announcementCreateSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.createAnnouncement(getActor(req), req.body);
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/notifications/:id/publish",
  requirePermission("NOTIFICATIONS_MANAGE"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.publishAnnouncement(getActor(req), getParamId(req));
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/notifications/:id",
  requirePermission("NOTIFICATIONS_MANAGE"),
  validateBody(announcementUpdateSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.updateAnnouncement(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.delete(
  "/notifications/:id",
  requirePermission("NOTIFICATIONS_MANAGE"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.deleteAnnouncement(getActor(req), getParamId(req));
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 9. SUPPORT TICKETS
// ==============================================================================
adminRouter.get(
  "/support",
  requirePermission("SUPPORT_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePagination(req);
      const data = await AdminOpsService.listSupportTickets({
        page,
        limit,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        priority: typeof req.query.priority === "string" ? req.query.priority : undefined,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/support/:id",
  requirePermission("SUPPORT_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.getSupportTicket(getParamId(req));
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/support/:id",
  requirePermission("SUPPORT_MANAGE"),
  validateBody(ticketUpdateSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.updateSupportTicket(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  "/support/:id/reply",
  requirePermission("SUPPORT_MANAGE"),
  validateBody(ticketReplySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.replySupportTicket(
        getActor(req),
        getParamId(req),
        req.body
      );
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 10. SYSTEM HEALTH, AUDIT LOGS & LOGIN HISTORY
// ==============================================================================
adminRouter.get(
  "/system/health",
  requirePermission("SYSTEM_HEALTH_VIEW"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.getSystemHealth();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/audit-logs",
  requirePermission("AUDIT_LOGS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePagination(req);
      const data = await AdminOpsService.getAuditLogs({
        page,
        limit,
        action: typeof req.query.action === "string" ? req.query.action : undefined,
        result: typeof req.query.result === "string" ? req.query.result : undefined,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/login-history",
  requirePermission("AUDIT_LOGS_VIEW"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit } = parsePagination(req);
      const data = await AdminOpsService.getLoginHistory({
        page,
        limit,
        success: typeof req.query.success === "string" ? req.query.success : undefined,
      });
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

// ==============================================================================
// 11. ADMIN ACCOUNT SETTINGS (EMAIL & PASSWORD CHANGE)
// ==============================================================================
adminRouter.patch(
  "/settings/email",
  requirePermission("SETTINGS_SELF_MANAGE"),
  validateBody(updateEmailSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateOwnEmail(getActor(req), req.body);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/settings/password",
  requirePermission("SETTINGS_SELF_MANAGE"),
  validateBody(updatePasswordSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminService.updateOwnPassword(getActor(req), req.body);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  "/settings/system",
  requirePermission("SETTINGS_SYSTEM_MANAGE"),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const data = AdminOpsService.getSystemSettings();
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  "/settings/system",
  requirePermission("SETTINGS_SYSTEM_MANAGE"),
  validateBody(systemSettingsUpdateSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await AdminOpsService.updateSystemSettings(getActor(req), req.body);
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);
