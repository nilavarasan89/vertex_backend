import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";

export interface StorageUsageResult {
  hasCloudAccess: boolean;
  quotaBytes: number;
  usedBytes: number;
  remainingBytes: number;
  usagePercentage: number;
  plan: string;
  subscriptionStatus: string;
  subscriptionExpiresAt: string | null;
  documentCount: number;
}

export class StorageService {
  /**
   * Retrieves live cloud storage quota and consumption metrics for a user.
   */
  public static async getUserStorageUsage(userId: string): Promise<StorageUsageResult> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        storageQuotaBytes: true,
        storageUsedBytes: true,
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionExpiresAt: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, "Unauthorized", "User not found or inactive");
    }

    const documentCount = await prisma.document.count({
      where: { userId },
    });

    const plan = (user.storagePlan || "FREE").toUpperCase();
    const status = (user.subscriptionStatus || "FREE").toUpperCase();
    const now = new Date();
    const hasPastExpiry = user.subscriptionExpiresAt !== null && user.subscriptionExpiresAt < now;
    const isExpired =
      status === "EXPIRED" ||
      hasPastExpiry ||
      (status === "CANCELLED" && (user.subscriptionExpiresAt === null || hasPastExpiry));

    const isPaidPlan =
      plan === "SUBSCRIPTION" ||
      plan === "PRO_MONTHLY" ||
      plan === "PRO_YEARLY" ||
      status === "ACTIVE";
    const hasCloudAccess = isPaidPlan && !isExpired && status !== "FREE";

    const quota = Number(user.storageQuotaBytes);
    const used = Number(user.storageUsedBytes);
    const remaining = Math.max(0, quota - used);
    const percentage = quota > 0 ? (used / quota) * 100 : 0;

    return {
      hasCloudAccess,
      quotaBytes: quota,
      usedBytes: used,
      remainingBytes: remaining,
      usagePercentage: Number(percentage.toFixed(2)),
      plan: user.storagePlan,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionExpiresAt: user.subscriptionExpiresAt
        ? user.subscriptionExpiresAt.toISOString()
        : null,
      documentCount,
    };
  }
}
