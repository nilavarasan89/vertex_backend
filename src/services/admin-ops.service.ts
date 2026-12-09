import { prisma } from "../lib/prisma";
import { env } from "../config/environment";
import { AppError } from "../errors/app-error";
import { AdminAuditService } from "./admin-audit.service";
import { AdminActor } from "./admin.service";
import { OllamaService } from "./ollama.service";
import { S3Service } from "./s3.service";
import { isRazorpayConfigured } from "../config/razorpay";

export class AdminOpsService {
  public static async getAiManagement() {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    let ollamaHealth: {
      status: string;
      isOnline: boolean;
      modelAvailable: boolean;
      configuredModel: string;
      availableModels: string[];
      processingLocation: string;
      latencyMs?: number;
      error?: string;
    };

    try {
      const trustedUrl = OllamaService.resolveTrustedBaseUrl();
      ollamaHealth = await OllamaService.getStatus(trustedUrl);
    } catch (err: any) {
      ollamaHealth = {
        status: "offline",
        isOnline: false,
        modelAvailable: false,
        configuredModel: env.OLLAMA_MODEL,
        availableModels: [],
        processingLocation: "unknown",
        error: err?.message || "Health check failed",
      };
    }

    const [
      totalAiMessages,
      failedAiMessages,
      monthlyAiMessages,
      dailyUsageAgg,
      consentedUsersCount,
      totalUsersCount,
      topQuotaUsers,
    ] = await Promise.all([
      prisma.aiMessage.count(),
      prisma.aiMessage.count({ where: { status: "FAILED" } }),
      prisma.aiMessage.count({ where: { createdAt: { gte: startOfMonth } } }),
      prisma.assistantDailyUsage.aggregate({
        where: { date: todayStr },
        _sum: { messagesCount: true, summariesCount: true, workflowsCount: true },
      }),
      prisma.user.count({ where: { cloudAiConsent: true } }),
      prisma.user.count(),
      prisma.assistantDailyUsage.findMany({
        where: { date: todayStr },
        orderBy: { messagesCount: "desc" },
        take: 10,
        include: {
          user: { select: { id: true, email: true, fullName: true, subscriptionStatus: true } },
        },
      }),
    ]);

    return {
      generatedAt: now.toISOString(),
      provider: env.AI_PROVIDER,
      configuredModel: env.OLLAMA_MODEL,
      tunnelEnabled: env.OLLAMA_TUNNEL_ENABLED,
      tunnelAccessMode: env.OLLAMA_TUNNEL_ACCESS_MODE,
      ollama: {
        status: ollamaHealth.status,
        isOnline: ollamaHealth.isOnline,
        modelAvailable: ollamaHealth.modelAvailable,
        availableModels: ollamaHealth.availableModels,
        processingLocation: ollamaHealth.processingLocation,
        latencyMs: ollamaHealth.latencyMs ?? null,
        error: ollamaHealth.error ?? null,
      },
      metrics: {
        totalRequests: totalAiMessages,
        successfulRequests: Math.max(0, totalAiMessages - failedAiMessages),
        failedRequests: failedAiMessages,
        dailyRequests: dailyUsageAgg._sum.messagesCount || 0,
        monthlyRequests: monthlyAiMessages,
        consentedUsers: consentedUsersCount,
        nonConsentedUsers: Math.max(0, totalUsersCount - consentedUsersCount),
      },
      topDailyUsers: topQuotaUsers.map((u) => ({
        userId: u.userId,
        email: u.user.email,
        fullName: u.user.fullName,
        subscriptionStatus: u.user.subscriptionStatus,
        messagesCount: u.messagesCount,
        summariesCount: u.summariesCount,
        workflowsCount: u.workflowsCount,
      })),
    };
  }

  public static async updateUserAiQuotaOrConsent(
    actor: AdminActor,
    userId: string,
    input: { resetTodayQuota?: boolean; revokeCloudAiConsent?: boolean }
  ) {
    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, cloudAiConsent: true },
    });
    if (!target) {
      throw new AppError(404, "NotFound", "User not found");
    }

    if (input.revokeCloudAiConsent) {
      await prisma.user.update({
        where: { id: userId },
        data: { cloudAiConsent: false, cloudAiConsentAt: null },
      });
    }

    if (input.resetTodayQuota) {
      const todayStr = new Date().toISOString().slice(0, 10);
      await prisma.assistantDailyUsage.updateMany({
        where: { userId, date: todayStr },
        data: { messagesCount: 0, summariesCount: 0, workflowsCount: 0 },
      });
    }

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "AI_ACCESS_UPDATED",
      targetType: "USER",
      targetId: userId,
      result: "SUCCESS",
      metadata: {
        targetEmail: target.email,
        resetTodayQuota: Boolean(input.resetTodayQuota),
        revokeCloudAiConsent: Boolean(input.revokeCloudAiConsent),
      },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return { message: "AI access controls updated" };
  }

  public static async getDocumentAnalytics(days = 30) {
    const start = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000);
    const [groupedOps, groupedAiJobs, signatureCounts, dailyLogs] = await Promise.all([
      prisma.documentOperationLog.groupBy({
        by: ["operationType", "status"],
        where: { createdAt: { gte: start } },
        _count: { _all: true },
        _avg: { durationMs: true },
      }),
      prisma.aiJob.groupBy({
        by: ["jobType", "status"],
        where: { createdAt: { gte: start } },
        _count: { _all: true },
      }),
      prisma.signatureRequest.groupBy({
        by: ["status"],
        where: { createdAt: { gte: start } },
        _count: { _all: true },
      }),
      prisma.documentOperationLog.findMany({
        where: { createdAt: { gte: start } },
        select: { createdAt: true, status: true },
      }),
    ]);

    const toolsMap = new Map<
      string,
      { tool: string; total: number; success: number; failed: number; avgDurationMs: number | null }
    >();

    for (const row of groupedOps) {
      const existing = toolsMap.get(row.operationType) || {
        tool: row.operationType,
        total: 0,
        success: 0,
        failed: 0,
        avgDurationMs: null,
      };
      const count = row._count._all;
      existing.total += count;
      if (row.status === "SUCCESS") {
        existing.success += count;
        existing.avgDurationMs = row._avg.durationMs ? Math.round(row._avg.durationMs) : null;
      } else {
        existing.failed += count;
      }
      toolsMap.set(row.operationType, existing);
    }

    const dailyMap = new Map<string, { date: string; success: number; failed: number }>();
    for (const log of dailyLogs) {
      const day = log.createdAt.toISOString().slice(0, 10);
      const b = dailyMap.get(day) || { date: day, success: 0, failed: 0 };
      if (log.status === "SUCCESS") b.success += 1;
      else b.failed += 1;
      dailyMap.set(day, b);
    }

    return {
      generatedAt: new Date().toISOString(),
      rangeDays: days,
      operationsByTool: Array.from(toolsMap.values()),
      aiJobsByType: groupedAiJobs.map((j) => ({
        jobType: j.jobType,
        status: j.status,
        count: j._count._all,
      })),
      signatureSummary: signatureCounts.map((s) => ({
        status: s.status,
        count: s._count._all,
      })),
      dailyTrend: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  public static async getStorageOverview() {
    const s3Status = S3Service.getStatus();
    let s3Reachable: boolean | null = null;
    if (s3Status.configured) {
      try {
        const res = await S3Service.testS3ConnectionAndOperations();
        s3Reachable = res.success;
      } catch {
        s3Reachable = false;
      }
    }

    const [docAgg, userStorageAgg, planBreakdown, topUsers] = await Promise.all([
      prisma.document.aggregate({
        _sum: { fileSizeBytes: true },
        _count: { _all: true },
      }),
      prisma.user.aggregate({
        _sum: { storageUsedBytes: true, storageQuotaBytes: true },
      }),
      prisma.user.groupBy({
        by: ["storagePlan"],
        _sum: { storageUsedBytes: true },
        _count: { _all: true },
      }),
      prisma.user.findMany({
        orderBy: { storageUsedBytes: "desc" },
        take: 10,
        select: {
          id: true,
          email: true,
          fullName: true,
          storagePlan: true,
          storageUsedBytes: true,
          storageQuotaBytes: true,
          _count: { select: { documents: true } },
        },
      }),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      service: {
        ...s3Status,
        reachable: s3Reachable,
      },
      totals: {
        totalDocuments: docAgg._count._all,
        totalDocumentBytes: Number(docAgg._sum.fileSizeBytes || 0),
        totalUserUsedBytes: Number(userStorageAgg._sum.storageUsedBytes || 0),
        totalUserQuotaBytes: Number(userStorageAgg._sum.storageQuotaBytes || 0),
      },
      byPlan: planBreakdown.map((p) => ({
        plan: p.storagePlan,
        usersCount: p._count._all,
        usedBytes: Number(p._sum.storageUsedBytes || 0),
      })),
      topConsumers: topUsers.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        storagePlan: u.storagePlan,
        usedBytes: Number(u.storageUsedBytes),
        quotaBytes: Number(u.storageQuotaBytes),
        documentsCount: u._count.documents,
      })),
    };
  }

  public static async listAnnouncements(status?: string) {
    const where: any = {};
    if (status && status !== "ALL") {
      where.status = status.toUpperCase();
    }
    return prisma.announcement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        createdBy: { select: { id: true, email: true, fullName: true } },
      },
    });
  }

  public static async createAnnouncement(
    actor: AdminActor,
    input: {
      title: string;
      message: string;
      category?: string;
      severity?: string;
      status?: string;
      scheduledAt?: string | null;
      expiresAt?: string | null;
    }
  ) {
    const status = (input.status || "DRAFT").toUpperCase();
    const publishedAt = status === "PUBLISHED" ? new Date() : null;
    const deliveryCount =
      status === "PUBLISHED" ? await prisma.user.count({ where: { isActive: true } }) : 0;

    const item = await prisma.announcement.create({
      data: {
        title: input.title,
        message: input.message,
        category: (input.category || "GENERAL").toUpperCase(),
        severity: (input.severity || "INFO").toUpperCase(),
        status,
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        publishedAt,
        deliveryCount,
        createdById: actor.id,
      },
    });

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: status === "PUBLISHED" ? "ANNOUNCEMENT_PUBLISHED" : "ANNOUNCEMENT_CREATED",
      targetType: "ANNOUNCEMENT",
      targetId: item.id,
      result: "SUCCESS",
      metadata: { title: item.title, status: item.status, deliveryCount },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return item;
  }

  public static async updateAnnouncement(
    actor: AdminActor,
    id: string,
    input: {
      title?: string;
      message?: string;
      category?: string;
      severity?: string;
      status?: string;
      scheduledAt?: string | null;
      expiresAt?: string | null;
    }
  ) {
    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NotFound", "Announcement not found");
    }

    const nextStatus = input.status ? input.status.toUpperCase() : existing.status;
    const deliveryCount =
      nextStatus === "PUBLISHED" && existing.status !== "PUBLISHED"
        ? await prisma.user.count({ where: { isActive: true } })
        : existing.deliveryCount;

    const updated = await prisma.announcement.update({
      where: { id },
      data: {
        title: input.title ?? existing.title,
        message: input.message ?? existing.message,
        category: input.category ? input.category.toUpperCase() : existing.category,
        severity: input.severity ? input.severity.toUpperCase() : existing.severity,
        status: nextStatus,
        scheduledAt:
          input.scheduledAt !== undefined
            ? input.scheduledAt
              ? new Date(input.scheduledAt)
              : null
            : existing.scheduledAt,
        expiresAt:
          input.expiresAt !== undefined
            ? input.expiresAt
              ? new Date(input.expiresAt)
              : null
            : existing.expiresAt,
        publishedAt:
          nextStatus === "PUBLISHED" && !existing.publishedAt
            ? new Date()
            : existing.publishedAt,
        deliveryCount,
      },
    });

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "ANNOUNCEMENT_UPDATED",
      targetType: "ANNOUNCEMENT",
      targetId: id,
      result: "SUCCESS",
      metadata: { title: updated.title, status: updated.status },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return updated;
  }

  public static async deleteAnnouncement(actor: AdminActor, id: string) {
    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NotFound", "Announcement not found");
    }
    await prisma.announcement.delete({ where: { id } });

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "ANNOUNCEMENT_DELETED",
      targetType: "ANNOUNCEMENT",
      targetId: id,
      result: "SUCCESS",
      metadata: { title: existing.title },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return { deleted: true, id };
  }

  public static async publishAnnouncement(actor: AdminActor, id: string) {
    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NotFound", "Announcement not found");
    }

    const activeUserCount = await prisma.user.count({ where: { isActive: true } });
    const updated = await prisma.announcement.update({
      where: { id },
      data: {
        status: "PUBLISHED",
        publishedAt: new Date(),
        deliveryCount: activeUserCount,
      },
    });

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "ANNOUNCEMENT_PUBLISHED",
      targetType: "ANNOUNCEMENT",
      targetId: id,
      result: "SUCCESS",
      metadata: { title: updated.title, deliveryCount: activeUserCount },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return updated;
  }

  public static async listSupportTickets(params: {
    page: number;
    limit: number;
    status?: string;
    priority?: string;
    search?: string;
  }) {
    const where: any = {};
    if (params.status && params.status !== "ALL") where.status = params.status.toUpperCase();
    if (params.priority && params.priority !== "ALL") where.priority = params.priority.toUpperCase();
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      where.OR = [
        { subject: { contains: q, mode: "insensitive" } },
        { userEmail: { contains: q, mode: "insensitive" } },
      ];
    }

    const skip = (params.page - 1) * params.limit;
    const [total, items] = await Promise.all([
      prisma.supportTicket.count({ where }),
      prisma.supportTicket.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take: params.limit,
        include: {
          assignedAdmin: { select: { id: true, email: true, fullName: true } },
          _count: { select: { messages: true } },
        },
      }),
    ]);

    return {
      items,
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  public static async getSupportTicket(id: string) {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id },
      include: {
        assignedAdmin: { select: { id: true, email: true, fullName: true } },
        messages: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!ticket) {
      throw new AppError(404, "NotFound", "Support ticket not found");
    }
    return ticket;
  }

  public static async updateSupportTicket(
    actor: AdminActor,
    id: string,
    input: { status?: string; priority?: string; assignedAdminId?: string | null }
  ) {
    const existing = await prisma.supportTicket.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NotFound", "Support ticket not found");
    }

    const nextStatus = input.status ? input.status.toUpperCase() : existing.status;
    const updated = await prisma.supportTicket.update({
      where: { id },
      data: {
        status: nextStatus,
        priority: input.priority ? input.priority.toUpperCase() : existing.priority,
        assignedAdminId:
          input.assignedAdminId !== undefined ? input.assignedAdminId : existing.assignedAdminId,
        resolvedAt: nextStatus === "RESOLVED" || nextStatus === "CLOSED" ? new Date() : null,
      },
    });

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "SUPPORT_TICKET_UPDATED",
      targetType: "SUPPORT_TICKET",
      targetId: id,
      result: "SUCCESS",
      metadata: { status: updated.status, priority: updated.priority },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return updated;
  }

  public static async replySupportTicket(
    actor: AdminActor,
    id: string,
    input: { message: string; isInternalNote?: boolean }
  ) {
    const existing = await prisma.supportTicket.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NotFound", "Support ticket not found");
    }

    const reply = await prisma.supportTicketMessage.create({
      data: {
        ticketId: id,
        senderId: actor.id,
        senderRole: "ADMIN",
        message: input.message,
        isInternalNote: Boolean(input.isInternalNote),
      },
    });

    if (!input.isInternalNote && existing.status === "OPEN") {
      await prisma.supportTicket.update({
        where: { id },
        data: { status: "IN_PROGRESS" },
      });
    }

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: input.isInternalNote ? "SUPPORT_TICKET_NOTE_ADDED" : "SUPPORT_TICKET_REPLIED",
      targetType: "SUPPORT_TICKET",
      targetId: id,
      result: "SUCCESS",
      metadata: { isInternalNote: Boolean(input.isInternalNote) },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return reply;
  }

  private static runtimeSettings = {
    maintenanceBannerEnabled: false,
    maintenanceMessage: "",
  };

  public static getSystemSettings() {
    return {
      nodeEnv: env.NODE_ENV,
      legalDocumentsApproved: env.LEGAL_DOCUMENTS_APPROVED,
      aiProvider: env.AI_PROVIDER,
      ollamaModel: env.OLLAMA_MODEL,
      ollamaTunnelEnabled: env.OLLAMA_TUNNEL_ENABLED,
      ollamaTunnelAccessMode: env.OLLAMA_TUNNEL_ACCESS_MODE,
      storageDriver: S3Service.getStatus().driver,
      razorpayConfigured: isRazorpayConfigured(),
      resendConfigured: Boolean(env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 0),
      smtpConfigured: Boolean(env.SMTP_HOST && env.SMTP_USER),
      maintenanceBannerEnabled: AdminOpsService.runtimeSettings.maintenanceBannerEnabled,
      maintenanceMessage: AdminOpsService.runtimeSettings.maintenanceMessage,
    };
  }

  public static async updateSystemSettings(
    actor: AdminActor,
    input: { maintenanceBannerEnabled?: boolean; maintenanceMessage?: string }
  ) {
    if (typeof input.maintenanceBannerEnabled === "boolean") {
      AdminOpsService.runtimeSettings.maintenanceBannerEnabled = input.maintenanceBannerEnabled;
    }
    if (typeof input.maintenanceMessage === "string") {
      AdminOpsService.runtimeSettings.maintenanceMessage = input.maintenanceMessage.trim();
    }

    await AdminAuditService.log({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "SYSTEM_SETTINGS_UPDATED",
      targetType: "SYSTEM",
      targetId: "runtime_settings",
      result: "SUCCESS",
      metadata: {
        maintenanceBannerEnabled: AdminOpsService.runtimeSettings.maintenanceBannerEnabled,
      },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });

    return AdminOpsService.getSystemSettings();
  }

  public static async getSystemHealth() {
    const checkedAt = new Date().toISOString();

    // 1. PostgreSQL Probe
    const dbStart = Date.now();
    let dbStatus: "ONLINE" | "OFFLINE" = "OFFLINE";
    let dbLatencyMs: number | null = null;
    let dbError: string | null = null;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbStatus = "ONLINE";
      dbLatencyMs = Date.now() - dbStart;
    } catch (err: any) {
      dbError = err?.message || "Database probe failed";
    }

    // 2. Ollama / Cloudflare Tunnel / Proxy Probe
    let aiStatus: "ONLINE" | "DEGRADED" | "OFFLINE" = "OFFLINE";
    let aiLatencyMs: number | null = null;
    let aiError: string | null = null;
    try {
      const trustedUrl = OllamaService.resolveTrustedBaseUrl();
      const health = await OllamaService.getStatus(trustedUrl);
      aiLatencyMs = health.latencyMs ?? null;
      aiStatus = health.isOnline ? (health.modelAvailable ? "ONLINE" : "DEGRADED") : "OFFLINE";
      aiError = health.error ?? null;
    } catch (err: any) {
      aiError = err?.message || "AI service unreachable";
    }

    // 3. Cloud Storage (S3) Probe
    const s3Info = S3Service.getStatus();
    let storageStatus: "ONLINE" | "DEGRADED" | "OFFLINE" | "UNKNOWN" = "UNKNOWN";
    let storageError: string | null = null;
    if (s3Info.configured) {
      try {
        const res = await S3Service.testS3ConnectionAndOperations();
        storageStatus = res.success ? "ONLINE" : "OFFLINE";
        storageError = res.success ? null : res.error || res.message;
      } catch (err: any) {
        storageStatus = "OFFLINE";
        storageError = err?.message || "S3 connectivity check failed";
      }
    } else {
      storageStatus = "DEGRADED";
      storageError = "Using local filesystem storage (S3 credentials not configured)";
    }

    // 4. Razorpay & Resend Email Configuration Check
    const razorpayConfigured = isRazorpayConfigured();
    const resendConfigured = Boolean(env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 0);
    const smtpConfigured = Boolean(env.SMTP_HOST && env.SMTP_USER);
    const emailConfigured = resendConfigured || smtpConfigured;

    return {
      checkedAt,
      services: [
        {
          name: "Backend API",
          status: "ONLINE",
          latencyMs: 0,
          details: `Uptime ${Math.floor(process.uptime())}s (${process.version})`,
          checkedAt,
        },
        {
          name: "PostgreSQL Database",
          status: dbStatus,
          latencyMs: dbLatencyMs,
          details: dbError || "Connected and responsive",
          checkedAt,
        },
        {
          name: "Ollama / Qwen AI & Tunnel",
          status: aiStatus,
          latencyMs: aiLatencyMs,
          details: aiError || `Model ${env.OLLAMA_MODEL} (${env.OLLAMA_TUNNEL_ENABLED ? "Tunnel enabled" : "Local"})`,
          checkedAt,
        },
        {
          name: "Cloud Storage (AWS S3)",
          status: storageStatus,
          latencyMs: null,
          details: storageError || `Driver: ${s3Info.driver} (${s3Info.region})`,
          checkedAt,
        },
        {
          name: "Razorpay Payments",
          status: razorpayConfigured ? "ONLINE" : "UNKNOWN",
          latencyMs: null,
          details: razorpayConfigured ? "Gateway credentials configured" : "Razorpay keys not configured",
          checkedAt,
        },
        {
          name: "Email & Notification Service",
          status: emailConfigured ? "ONLINE" : "DEGRADED",
          latencyMs: null,
          details: resendConfigured
            ? `Resend configured (${env.EMAIL_FROM || "onboarding@resend.dev"})`
            : smtpConfigured
            ? "SMTP transport configured"
            : "Resend/SMTP not configured; in-app announcements active",
          checkedAt,
        },
      ],
    };
  }

  public static async getAuditLogs(params: {
    page: number;
    limit: number;
    action?: string;
    result?: string;
    search?: string;
  }) {
    const where: any = {};
    if (params.action && params.action !== "ALL") where.action = params.action;
    if (params.result && params.result !== "ALL") where.result = params.result;
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      where.OR = [
        { actorEmail: { contains: q, mode: "insensitive" } },
        { action: { contains: q, mode: "insensitive" } },
        { targetId: { contains: q, mode: "insensitive" } },
      ];
    }

    const skip = (params.page - 1) * params.limit;
    const [total, items] = await Promise.all([
      prisma.adminAuditLog.count({ where }),
      prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: params.limit,
      }),
    ]);

    return {
      items,
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  public static async getLoginHistory(params: { page: number; limit: number; success?: string }) {
    const where: any = {};
    if (params.success === "true") where.success = true;
    if (params.success === "false") where.success = false;

    const skip = (params.page - 1) * params.limit;
    const [total, items] = await Promise.all([
      prisma.adminLoginHistory.count({ where }),
      prisma.adminLoginHistory.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: params.limit,
      }),
    ]);

    return {
      items,
      pagination: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }
}
