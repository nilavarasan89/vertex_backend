import { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";

export const SUBSCRIPTION_REQUIRED_MESSAGE =
  "Cloud Vault is available with a subscription. Upgrade your plan to access cloud storage.";
export const SUBSCRIPTION_EXPIRED_MESSAGE =
  "Your subscription has expired. Upgrade your plan to access cloud storage.";

/**
 * Middleware that strictly verifies the authenticated user has an active subscription
 * for cloud operations. Rejects FREE members with HTTP 403.
 */
export async function requireCloudAccess(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const userId = req.user?.id;
  if (!userId) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Authentication required",
    });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionExpiresAt: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      res.status(401).json({
        error: "Unauthorized",
        message: "User account is invalid or deactivated",
      });
      return;
    }

    const plan = (user.storagePlan || "FREE").toUpperCase();
    const status = (user.subscriptionStatus || "FREE").toUpperCase();
    const isFree = plan === "FREE" || status === "FREE" || status === "INACTIVE";

    // 1. FREE Plan rejection
    if (isFree) {
      res.status(403).json({
        error: "Forbidden",
        code: "SUBSCRIPTION_REQUIRED",
        message: SUBSCRIPTION_REQUIRED_MESSAGE,
      });
      return;
    }

    // 2. Expired / Cancelled Subscription checks
    const now = new Date();
    const hasPastExpiry = user.subscriptionExpiresAt !== null && user.subscriptionExpiresAt < now;
    const isExpired =
      status === "EXPIRED" ||
      hasPastExpiry ||
      (status === "CANCELLED" && (user.subscriptionExpiresAt === null || hasPastExpiry));

    if (isExpired) {
      // If method modifies cloud data (POST, PUT, PATCH, DELETE), reject immediately
      if (req.method !== "GET") {
        res.status(403).json({
          error: "Forbidden",
          code: "SUBSCRIPTION_EXPIRED",
          message: SUBSCRIPTION_EXPIRED_MESSAGE,
        });
        return;
      }
      // For GET requests on expired subscriptions, allow reading and downloading existing files
      // Preserves existing cloud documents safely without deleting them
      res.locals.subscriptionExpired = true;
    }

    next();
  } catch (err) {
    next(err);
  }
}
