import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import { UsageLimitError } from "../errors/usage-limit-error";
import {
  SUBSCRIPTION_PLANS,
  SubscriptionPlanConfig,
} from "../config/subscription-plans";

export interface QuotaReservationTicket {
  userId: string;
  date: string;
  startTime: number;
  model: string;
  processingLocation: "local" | "remote";
}

export interface UserQuotaStatus {
  userId: string;
  planId: string;
  planName: string;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  resetAt: string;
  upgradeAvailable: boolean;
}

export class OllamaQuotaService {
  /**
   * Returns current UTC date string in "YYYY-MM-DD" format.
   */
  public static getTodayDateString(): string {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = String(now.getUTCMonth() + 1).padStart(2, "0");
    const day = String(now.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  /**
   * Returns the exact next midnight UTC timestamp when daily quotas reset.
   */
  public static getResetTimestamp(): Date {
    const now = new Date();
    return new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
        0,
        0,
        0,
        0
      )
    );
  }

  /**
   * Retrieves user's active subscription plan, verifying validity and expiration.
   */
  public static async getUserPlan(userId: string): Promise<SubscriptionPlanConfig> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionExpiresAt: true,
      },
    });

    if (!user) {
      return SUBSCRIPTION_PLANS.FREE;
    }

    const planId = (user.storagePlan || "FREE").toUpperCase();
    const isPro = planId === "PRO_MONTHLY" || planId === "PRO_YEARLY";

    if (isPro) {
      if (user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
        await prisma.user.update({
          where: { id: userId },
          data: {
            subscriptionStatus: "EXPIRED",
            storagePlan: "FREE",
          },
        });
        return SUBSCRIPTION_PLANS.FREE;
      }

      if (user.subscriptionStatus === "ACTIVE" || user.subscriptionStatus === "FREE") {
        return SUBSCRIPTION_PLANS[planId] || SUBSCRIPTION_PLANS.FREE;
      }
    }

    return SUBSCRIPTION_PLANS.FREE;
  }

  /**
   * Atomically checks and reserves one request slot in PostgreSQL using a row lock (FOR UPDATE).
   * Prevents race conditions from concurrent requests bypassing the daily message quota.
   * Throws UsageLimitError (429) if the daily limit is exhausted.
   */
  public static async reserveQuotaSlot(
    userId: string,
    model: string,
    processingLocation: "local" | "remote"
  ): Promise<QuotaReservationTicket> {
    const date = this.getTodayDateString();
    const plan = await this.getUserPlan(userId);
    const resetAt = this.getResetTimestamp();

    await prisma.$transaction(async (tx) => {
      // 1. Ensure the record exists for today
      await tx.assistantDailyUsage.upsert({
        where: {
          userId_date: {
            userId,
            date,
          },
        },
        create: {
          userId,
          date,
          messagesCount: 0,
        },
        update: {},
      });

      // 2. Lock the row for update to prevent concurrent race condition
      const rows = await tx.$queryRaw<Array<{ messages_count: number }>>`
        SELECT messages_count FROM "assistant_daily_usages"
        WHERE user_id = ${userId} AND date = ${date}
        FOR UPDATE
      `;

      const currentUsed = rows[0]?.messages_count ?? 0;

      // 3. Check limit
      if (currentUsed >= plan.dailyMessageLimit) {
        throw new UsageLimitError({
          message: `You have reached your daily AI chatbot limit of ${plan.dailyMessageLimit} requests. Upgrade to Pro for increased usage limits.`,
          limitType: "messages",
          used: currentUsed,
          limit: plan.dailyMessageLimit,
          resetAt: resetAt.toISOString(),
          upgradeAvailable: plan.id === "FREE",
        });
      }

      // 4. Atomically increment the message counter
      await tx.assistantDailyUsage.update({
        where: {
          userId_date: {
            userId,
            date,
          },
        },
        data: {
          messagesCount: { increment: 1 },
        },
      });
    });

    return {
      userId,
      date,
      startTime: Date.now(),
      model,
      processingLocation,
    };
  }

  /**
   * Commits the reserved quota upon successful AI inference.
   * Creates an audit UsageEvent record tracking execution time, model, and status.
   */
  public static async commitQuota(
    ticket: QuotaReservationTicket,
    extraMetadata: Record<string, any> = {}
  ): Promise<void> {
    const durationMs = Date.now() - ticket.startTime;

    await prisma.usageEvent.create({
      data: {
        userId: ticket.userId,
        eventType: "OLLAMA_CHAT",
        units: 1,
        metadata: {
          status: "SUCCESS",
          durationMs,
          model: ticket.model,
          processingLocation: ticket.processingLocation,
          ...extraMetadata,
        },
      },
    });
  }

  /**
   * Rolls back the reserved quota if Ollama inference fails, times out, or encounters an error.
   * Does NOT count failed requests toward the user's daily quota.
   * Logs a FAILED event with zero units for system telemetry and debugging.
   */
  public static async rollbackQuota(
    ticket: QuotaReservationTicket,
    err: any
  ): Promise<void> {
    const durationMs = Date.now() - ticket.startTime;

    try {
      // 1. Safely decrement the message count
      const existing = await prisma.assistantDailyUsage.findUnique({
        where: {
          userId_date: {
            userId: ticket.userId,
            date: ticket.date,
          },
        },
      });

      if (existing && existing.messagesCount > 0) {
        await prisma.assistantDailyUsage.update({
          where: {
            userId_date: {
              userId: ticket.userId,
              date: ticket.date,
            },
          },
          data: {
            messagesCount: { decrement: 1 },
          },
        });
      }

      // 2. Log failed event with 0 consumed units
      await prisma.usageEvent.create({
        data: {
          userId: ticket.userId,
          eventType: "OLLAMA_CHAT_FAILED",
          units: 0,
          metadata: {
            status: "FAILED",
            durationMs,
            model: ticket.model,
            processingLocation: ticket.processingLocation,
            errorMessage: err?.message || "Unknown error during Ollama inference",
          },
        },
      });
    } catch (rollbackErr) {
      console.error("[OllamaQuotaService] Error during rollback:", rollbackErr);
    }
  }

  /**
   * Returns current quota metrics for the authenticated user.
   */
  public static async getQuotaStatus(userId: string): Promise<UserQuotaStatus> {
    const date = this.getTodayDateString();
    const plan = await this.getUserPlan(userId);
    const resetAt = this.getResetTimestamp();

    const usage = await prisma.assistantDailyUsage.findUnique({
      where: {
        userId_date: {
          userId,
          date,
        },
      },
    });

    const usedToday = usage?.messagesCount ?? 0;
    const remainingToday = Math.max(0, plan.dailyMessageLimit - usedToday);

    return {
      userId,
      planId: plan.id,
      planName: plan.name,
      dailyLimit: plan.dailyMessageLimit,
      usedToday,
      remainingToday,
      resetAt: resetAt.toISOString(),
      upgradeAvailable: plan.id === "FREE",
    };
  }
}
