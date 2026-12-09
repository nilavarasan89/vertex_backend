import { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";

export const CLOUD_AI_CONSENT_REQUIRED_CODE = "CLOUD_AI_CONSENT_REQUIRED";
export const CLOUD_AI_CONSENT_REQUIRED_MESSAGE =
  "Cloud AI document processing requires explicit consent. Please grant Cloud AI consent in Account Settings.";

/**
 * Authoritative check against PostgreSQL for active Cloud AI processing consent.
 * Does NOT rely on stale JWT tokens, so consent revocations take effect immediately.
 */
export async function verifyUserCloudAiConsent(userId: string): Promise<boolean> {
  if (!userId || userId === "guest-local-user") {
    return false;
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { cloudAiConsent: true, isActive: true },
  });
  return Boolean(user && user.isActive && user.cloudAiConsent);
}

/**
 * Express middleware to strictly gate Cloud AI endpoints.
 * Rejects unauthenticated, inactive, or unconsented users with HTTP 403 Forbidden
 * and machine-readable code `CLOUD_AI_CONSENT_REQUIRED`.
 */
export async function requireCloudAiConsent(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const userId = req.user?.id;
  if (!userId || userId === "guest-local-user") {
    res.status(403).json({
      error: "Forbidden",
      code: CLOUD_AI_CONSENT_REQUIRED_CODE,
      message: CLOUD_AI_CONSENT_REQUIRED_MESSAGE,
    });
    return;
  }

  try {
    const hasConsent = await verifyUserCloudAiConsent(userId);
    if (!hasConsent) {
      res.status(403).json({
        error: "Forbidden",
        code: CLOUD_AI_CONSENT_REQUIRED_CODE,
        message: CLOUD_AI_CONSENT_REQUIRED_MESSAGE,
      });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
}
