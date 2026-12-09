import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import { UpdateProfileInput } from "../schemas/profile.schema";

export class ProfileService {
  /**
   * Retrieves profile details and account metadata.
   */
  public static async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        avatarUrl: true,
        preferences: true,
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionExpiresAt: true,
        storageQuotaBytes: true,
        storageUsedBytes: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(404, "NotFound", "User account not found or deactivated");
    }

    const documentCount = await prisma.document.count({
      where: { userId },
    });

    const teamCount = await prisma.teamMember.count({
      where: { userId },
    });

    const signatureCount = await prisma.signature.count({
      where: { userId },
    });

    const workflowCount = await prisma.workflow.count({
      where: { userId },
    });

    const plan = (user.storagePlan || "FREE").toUpperCase();
    const status = (user.subscriptionStatus || "FREE").toUpperCase();
    const isPaidPlan =
      plan === "SUBSCRIPTION" ||
      plan === "PRO_MONTHLY" ||
      plan === "PRO_YEARLY" ||
      status === "ACTIVE";
    const now = new Date();
    const hasPastExpiry = user.subscriptionExpiresAt !== null && user.subscriptionExpiresAt < now;
    const isExpired =
      status === "EXPIRED" ||
      hasPastExpiry ||
      (status === "CANCELLED" && (user.subscriptionExpiresAt === null || hasPastExpiry));
    const hasCloudAccess = isPaidPlan && !isExpired && status !== "FREE";

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      avatarUrl: user.avatarUrl,
      preferences: user.preferences || {
        theme: "system",
        notifications: { push: true, email: false },
        autoSync: true,
      },
      storagePlan: user.storagePlan,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
      storageQuotaBytes: Number(user.storageQuotaBytes),
      storageUsedBytes: Number(user.storageUsedBytes),
      hasCloudAccess,
      documentCount,
      teamCount,
      signatureCount,
      workflowCount,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  /**
   * Updates profile metadata (fullName, preferences, avatarUrl).
   */
  public static async updateProfile(userId: string, input: UpdateProfileInput) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new AppError(404, "NotFound", "User not found");
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        ...(input.preferences !== undefined ? { preferences: input.preferences as any } : {}),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        avatarUrl: true,
        preferences: true,
        updatedAt: true,
      },
    });

    return updated;
  }

  /**
   * Updates avatar URL.
   */
  public static async updateAvatar(userId: string, avatarUrl: string) {
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { avatarUrl },
      select: {
        id: true,
        avatarUrl: true,
      },
    });

    return {
      message: "Avatar updated successfully",
      avatarUrl: updated.avatarUrl,
    };
  }

  /**
   * Permanently deletes user account and cascaded data.
   */
  public static async deleteAccount(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new AppError(404, "NotFound", "User not found");
    }

    await prisma.user.delete({
      where: { id: userId },
    });

    return {
      message: "Account and associated data deleted permanently",
    };
  }
}
