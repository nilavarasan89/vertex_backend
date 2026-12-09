import { prisma } from "../../../lib/prisma";
import { AppError } from "../../../errors/app-error";
import { UsageLimitError } from "../../../errors/usage-limit-error";
import {
  SUBSCRIPTION_PLANS,
  SubscriptionPlanConfig,
} from "../../../config/subscription-plans";

export interface AssistantUsageStatus {
  plan: string;
  planName: string;
  isPremium: boolean;
  dailyMessageLimit: number;
  messagesUsed: number;
  messagesRemaining: number;
  dailyVoiceMinutes: number;
  voiceMinutesUsed: number;
  voiceMinutesRemaining: number;
  dailyRecommendations: number;
  recommendationsUsed: number;
  recommendationsRemaining: number;
  dailySummaries: number;
  summariesUsed: number;
  summariesRemaining: number;
  dailyWorkflows: number;
  workflowsUsed: number;
  workflowsRemaining: number;
  resetAt: string;
  upgradeAvailable: boolean;
}

export class AssistantUsageService {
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
    const tomorrow = new Date(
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
    return tomorrow;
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
      // Check expiration if set
      if (user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
        // Expired: downgrade in DB and return Free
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
   * Retrieves or initializes today's usage row for the user.
   */
  public static async getTodayUsage(userId: string) {
    const date = this.getTodayDateString();

    const usage = await prisma.assistantDailyUsage.findUnique({
      where: {
        userId_date: {
          userId,
          date,
        },
      },
    });

    if (usage) {
      return usage;
    }

    return {
      id: "virtual-today",
      userId,
      date,
      messagesCount: 0,
      voiceSeconds: 0,
      recommendationsCount: 0,
      summariesCount: 0,
      workflowsCount: 0,
    };
  }

  /**
   * Returns complete usage status for GET /api/assistant/usage.
   */
  public static async getUsageStatus(userId: string): Promise<AssistantUsageStatus> {
    const plan = await this.getUserPlan(userId);
    const usage = await this.getTodayUsage(userId);
    const resetAt = this.getResetTimestamp();

    const voiceMinutesUsed = Math.round((usage.voiceSeconds / 60) * 10) / 10;
    const voiceMinutesRemaining = Math.max(
      0,
      Math.round((plan.dailyVoiceMinutes - usage.voiceSeconds / 60) * 10) / 10
    );

    return {
      plan: plan.id,
      planName: plan.name,
      isPremium: plan.id !== "FREE",
      dailyMessageLimit: plan.dailyMessageLimit,
      messagesUsed: usage.messagesCount,
      messagesRemaining: Math.max(0, plan.dailyMessageLimit - usage.messagesCount),
      dailyVoiceMinutes: plan.dailyVoiceMinutes,
      voiceMinutesUsed,
      voiceMinutesRemaining,
      dailyRecommendations: plan.dailyRecommendations,
      recommendationsUsed: usage.recommendationsCount,
      recommendationsRemaining: Math.max(
        0,
        plan.dailyRecommendations - usage.recommendationsCount
      ),
      dailySummaries: plan.dailySummaries,
      summariesUsed: usage.summariesCount,
      summariesRemaining: Math.max(0, plan.dailySummaries - usage.summariesCount),
      dailyWorkflows: plan.dailyWorkflows,
      workflowsUsed: usage.workflowsCount,
      workflowsRemaining: Math.max(0, plan.dailyWorkflows - usage.workflowsCount),
      resetAt: resetAt.toISOString(),
      upgradeAvailable: plan.id === "FREE",
    };
  }

  /**
   * Validates if the user has available quota before executing an AI operation.
   * Throws a structured AppError(429) if limits are exhausted.
   */
  public static async validateQuotaBeforeExecution(
    userId: string,
    options: {
      voiceDurationSeconds?: number;
    } = {}
  ): Promise<{ plan: SubscriptionPlanConfig; todayUsage: any }> {
    const plan = await this.getUserPlan(userId);
    const todayUsage = await this.getTodayUsage(userId);
    const resetAt = this.getResetTimestamp();

    // 1. Check AI messages quota
    if (todayUsage.messagesCount >= plan.dailyMessageLimit) {
      throw new UsageLimitError({
        message:
          "You have reached your daily AI Assistant limit. Upgrade to Vertex Premium to get higher AI usage, longer voice access, and advanced agent workflows.",
        limitType: "messages",
        used: todayUsage.messagesCount,
        limit: plan.dailyMessageLimit,
        resetAt: resetAt.toISOString(),
        upgradeAvailable: plan.id === "FREE",
      });
    }

    // 2. Check voice input duration quota
    if (options.voiceDurationSeconds && options.voiceDurationSeconds > 0) {
      const allowedVoiceSeconds = plan.dailyVoiceMinutes * 60;
      if (todayUsage.voiceSeconds + options.voiceDurationSeconds > allowedVoiceSeconds) {
        throw new UsageLimitError({
          message: `You have reached your daily voice input limit of ${plan.dailyVoiceMinutes} minutes. Upgrade to Vertex Premium for 60 minutes of daily voice input.`,
          limitType: "voice_minutes",
          used: Math.round((todayUsage.voiceSeconds / 60) * 10) / 10,
          limit: plan.dailyVoiceMinutes,
          resetAt: resetAt.toISOString(),
          upgradeAvailable: plan.id === "FREE",
        });
      }
    }

    return { plan, todayUsage };
  }

  /**
   * Atomically records consumed usage in PostgreSQL and creates audit event log.
   */
  public static async recordConsumedUsage(
    userId: string,
    consumption: {
      messages?: number;
      voiceSeconds?: number;
      recommendations?: number;
      summaries?: number;
      workflows?: number;
      conversationId?: string;
    }
  ): Promise<AssistantUsageStatus> {
    const date = this.getTodayDateString();
    const messages = consumption.messages || 0;
    const voiceSeconds = consumption.voiceSeconds || 0;
    const recommendations = consumption.recommendations || 0;
    const summaries = consumption.summaries || 0;
    const workflows = consumption.workflows || 0;

    await prisma.$transaction(async (tx) => {
      // 1. Atomic upsert to daily usage row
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
          messagesCount: messages,
          voiceSeconds: voiceSeconds,
          recommendationsCount: recommendations,
          summariesCount: summaries,
          workflowsCount: workflows,
        },
        update: {
          messagesCount: { increment: messages },
          voiceSeconds: { increment: voiceSeconds },
          recommendationsCount: { increment: recommendations },
          summariesCount: { increment: summaries },
          workflowsCount: { increment: workflows },
        },
      });

      // 2. Log granular audit event
      if (messages > 0) {
        await tx.usageEvent.create({
          data: {
            userId,
            eventType: "CHAT_MESSAGE",
            units: messages,
            metadata: {
              conversationId: consumption.conversationId,
              voiceSeconds,
            },
          },
        });
      }

      if (voiceSeconds > 0) {
        await tx.usageEvent.create({
          data: {
            userId,
            eventType: "VOICE_INPUT",
            units: voiceSeconds,
            metadata: {
              conversationId: consumption.conversationId,
              durationSeconds: voiceSeconds,
            },
          },
        });
      }

      if (workflows > 0) {
        await tx.usageEvent.create({
          data: {
            userId,
            eventType: "WORKFLOW",
            units: workflows,
            metadata: {
              conversationId: consumption.conversationId,
            },
          },
        });
      }

      if (summaries > 0) {
        await tx.usageEvent.create({
          data: {
            userId,
            eventType: "DOCUMENT_SUMMARY",
            units: summaries,
            metadata: {
              conversationId: consumption.conversationId,
            },
          },
        });
      }
    });

    return await this.getUsageStatus(userId);
  }
}
