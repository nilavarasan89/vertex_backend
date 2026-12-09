import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { adminEventsBus } from "./admin-events.service";

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|apikey|api_key|signature|razorpay_key|private/i;

function sanitizeMetadata(input: unknown): Prisma.InputJsonValue | undefined {
  if (input === null || input === undefined) return undefined;
  if (typeof input !== "object") return input as Prisma.InputJsonValue;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeMetadata(item) ?? null) as Prisma.InputJsonValue;
  }

  const clean: Record<string, Prisma.InputJsonValue | null> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = "[REDACTED]";
    } else if (value && typeof value === "object") {
      clean[key] = (sanitizeMetadata(value) ?? null) as Prisma.InputJsonValue | null;
    } else if (value !== undefined) {
      clean[key] = value as Prisma.InputJsonValue;
    }
  }
  return clean;
}

export interface AuditLogInput {
  actorId?: string | null;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  result?: "SUCCESS" | "FAILURE" | "DENIED";
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface LoginHistoryInput {
  userId?: string | null;
  email: string;
  role?: string | null;
  success: boolean;
  failureReason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export class AdminAuditService {
  /**
   * Appends an immutable audit log entry. Never throws to avoid masking business errors,
   * but logs server-side if persistence fails.
   */
  public static async log(input: AuditLogInput): Promise<void> {
    try {
      await prisma.adminAuditLog.create({
        data: {
          actorId: input.actorId || null,
          actorEmail: input.actorEmail,
          actorRole: input.actorRole,
          action: input.action,
          targetType: input.targetType || null,
          targetId: input.targetId || null,
          result: input.result || "SUCCESS",
          metadata: sanitizeMetadata(input.metadata),
          ipAddress: input.ipAddress || null,
          userAgent: input.userAgent ? input.userAgent.slice(0, 500) : null,
        },
      });
      adminEventsBus.emitDomainEvent("ADMIN_ACTIVITY");
    } catch (err: any) {
      console.error("[AdminAuditService] Failed to persist audit log:", err?.message || err);
    }
  }

  /**
   * Records login attempts (both successful admin/user logins and failed attempts)
   * into admin_login_history for security monitoring.
   */
  public static async recordLoginAttempt(input: LoginHistoryInput): Promise<void> {
    try {
      await prisma.adminLoginHistory.create({
        data: {
          userId: input.userId || null,
          email: input.email,
          role: input.role || null,
          success: input.success,
          failureReason: input.failureReason || null,
          ipAddress: input.ipAddress || null,
          userAgent: input.userAgent ? input.userAgent.slice(0, 500) : null,
        },
      });
      adminEventsBus.emitDomainEvent("ADMIN_ACTIVITY");
    } catch (err: any) {
      console.error("[AdminAuditService] Failed to record login history:", err?.message || err);
    }
  }
}
