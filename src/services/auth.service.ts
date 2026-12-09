import crypto from "crypto";
import { OAuth2Client } from "google-auth-library";
import { prisma } from "../lib/prisma";
import { env } from "../config/environment";
import { AppError } from "../errors/app-error";
import { hashPassword, verifyPassword } from "../utils/password";
import {
  signAccessToken,
  generateRefreshTokenString,
  hashToken,
  getRefreshTokenExpiresAt,
} from "../utils/token";
import {
  RegisterInput,
  LoginInput,
  GoogleAuthInput,
  ForgotPasswordInput,
  VerifyResetOtpInput,
  ResetPasswordInput,
} from "../schemas/auth.schema";
import {
  RegisterResponse,
  LoginResponse,
  GoogleAuthResponse,
  AuthTokensResponse,
  SafeUserProfile,
} from "../types/auth.types";
import { EmailService } from "./email.service";
import { AdminAuditService } from "./admin-audit.service";
import { PresenceService } from "./presence.service";
import { adminEventsBus } from "./admin-events.service";
import { checkAndStartPasswordResetCooldown } from "../middlewares/rate-limiter";
import {
  isAdminRole,
  resolveEffectivePermissions,
} from "../config/admin-rbac";

// Precomputed valid bcrypt hash for constant-time comparison when email is not found
// Prevents user enumeration via timing attack
const DUMMY_BCRYPT_HASH = "$2b$10$wT8K8U9RzL4vG/X1.6oKCe.8OaM4B44bWJ5G5h2Y6h4F8s9b5L1re";

export const AUTHORITATIVE_TERMS_VERSION = "1.0.0";
export const AUTHORITATIVE_PRIVACY_VERSION = "1.0.0";

export class AuthService {
  /**
   * Registers a new user with email and hashed password, and establishes initial session tokens.
   */
  public static async register(input: RegisterInput): Promise<RegisterResponse> {
    const isProduction = (env.NODE_ENV || "development").toLowerCase() === "production";
    const isLegalApproved = Boolean(env.LEGAL_DOCUMENTS_APPROVED);

    // Hard gate: Do not permit public production registration with unapproved draft legal documents
    if (isProduction && !isLegalApproved) {
      throw new AppError(
        503,
        "ServiceUnavailable",
        "Public account registration is temporarily paused pending formal legal document publication."
      );
    }

    const existing = await prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });

    if (existing) {
      throw new AppError(409, "Conflict", "A user with this email already exists");
    }

    const passwordHash = await hashPassword(input.password);
    const now = new Date();

    // Authoritative policy versions controlled exclusively by the backend
    const termsVer = isLegalApproved
      ? AUTHORITATIVE_TERMS_VERSION
      : `${AUTHORITATIVE_TERMS_VERSION}-draft`;
    const privacyVer = isLegalApproved
      ? AUTHORITATIVE_PRIVACY_VERSION
      : `${AUTHORITATIVE_PRIVACY_VERSION}-draft`;

    const cloudAi = Boolean(input.cloudAiConsent);
    const marketing = Boolean(input.marketingOptIn);

    const user = await prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        fullName: input.fullName || null,
        termsAcceptedAt: now,
        termsVersion: termsVer,
        privacyNoticeAckAt: now,
        privacyPolicyVersion: privacyVer,
        cloudAiConsent: cloudAi,
        cloudAiConsentAt: cloudAi ? now : null,
        marketingOptIn: marketing,
        marketingOptInAt: marketing ? now : null,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionExpiresAt: true,
        termsAcceptedAt: true,
        termsVersion: true,
        privacyNoticeAckAt: true,
        privacyPolicyVersion: true,
        cloudAiConsent: true,
        marketingOptIn: true,
        createdAt: true,
      },
    });

    const termsPurpose = isLegalApproved
      ? "Acceptance of platform terms of service and acceptable use agreement."
      : "Pre-release draft terms of service reviewed during evaluation (approval pending).";
    const privacyPurpose = isLegalApproved
      ? "Statutory acknowledgment of privacy notice delivery pursuant to DPDPA 2023 Sec 5 and GDPR Art 13."
      : "Pre-release draft privacy notice reviewed during evaluation (approval pending).";

    // Record append-only audit entries in consent_audit_logs (no IP address collected by default)
    const auditEntries: Array<{
      userId: string;
      consentType: "TERMS_OF_SERVICE" | "PRIVACY_NOTICE_ACKNOWLEDGEMENT" | "CLOUD_AI_PROCESSING" | "MARKETING_COMMUNICATIONS";
      status: "GRANTED" | "WITHDRAWN";
      policyVersion: string;
      purpose: string;
      createdAt: Date;
    }> = [
      {
        userId: user.id,
        consentType: "TERMS_OF_SERVICE",
        status: "GRANTED",
        policyVersion: termsVer,
        purpose: termsPurpose,
        createdAt: now,
      },
      {
        userId: user.id,
        consentType: "PRIVACY_NOTICE_ACKNOWLEDGEMENT",
        status: "GRANTED",
        policyVersion: privacyVer,
        purpose: privacyPurpose,
        createdAt: now,
      },
    ];

    if (cloudAi) {
      auditEntries.push({
        userId: user.id,
        consentType: "CLOUD_AI_PROCESSING",
        status: "GRANTED",
        policyVersion: privacyVer,
        purpose: "Voluntary consent to process document text excerpts via Cloud AI providers (Google Gemini / OpenAI).",
        createdAt: now,
      });
    }

    if (marketing) {
      auditEntries.push({
        userId: user.id,
        consentType: "MARKETING_COMMUNICATIONS",
        status: "GRANTED",
        policyVersion: privacyVer,
        purpose: "Voluntary opt-in to receive product updates and newsletters via email.",
        createdAt: now,
      });
    }

    await prisma.consentAuditLog.createMany({
      data: auditEntries,
    });

    const accessToken = signAccessToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    const rawRefreshToken = generateRefreshTokenString();
    const tokenHash = hashToken(rawRefreshToken);
    const expiresAt = getRefreshTokenExpiresAt();

    await prisma.refreshToken.create({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt,
        deviceInfo: "Mobile App",
        lastActiveAt: new Date(),
      },
    });

    await PresenceService.recordHeartbeat(user.id).catch(() => {});
    adminEventsBus.emitDomainEvent("USER_REGISTERED");

    const hasCloudAccess =
      (user.storagePlan || "").toUpperCase() === "SUBSCRIPTION" &&
      (user.subscriptionStatus || "").toUpperCase() === "ACTIVE";

    return {
      message: "User registered successfully",
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        storagePlan: user.storagePlan,
        subscriptionStatus: user.subscriptionStatus,
        hasCloudAccess,
        termsAcceptedAt: user.termsAcceptedAt,
        privacyNoticeAckAt: user.privacyNoticeAckAt,
        cloudAiConsent: user.cloudAiConsent,
        marketingOptIn: user.marketingOptIn,
        createdAt: user.createdAt,
      },
    };
  }

  /**
   * Looks up a user by normalized email, falling back to case-insensitive match
   * for legacy rows that may have mixed-case email values in PostgreSQL.
   */
  private static async findUserByEmailNormalized(rawEmail: string) {
    const normalized = rawEmail.trim().toLowerCase();
    const exact = await prisma.user.findUnique({
      where: { email: normalized },
    });
    if (exact) return exact;

    const candidates = await prisma.user.findMany({
      where: { email: { equals: normalized, mode: "insensitive" } },
      take: 2,
    });
    if (candidates.length === 1) {
      return candidates[0];
    }
    return null;
  }

  /**
   * Authenticates user credentials and issues an access token + hashed refresh token.
   */
  public static async login(
    input: LoginInput & { userAgent?: string }
  ): Promise<LoginResponse> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const user = await this.findUserByEmailNormalized(normalizedEmail);

    if (!user || !user.passwordHash) {
      await verifyPassword(input.password, DUMMY_BCRYPT_HASH);
      const failureReason = !user ? "USER_NOT_FOUND" : "NO_PASSWORD_HASH";
      await AdminAuditService.recordLoginAttempt({
        userId: user?.id ?? null,
        email: user?.email ?? normalizedEmail,
        role: user?.role ?? null,
        success: false,
        failureReason,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      if (user && isAdminRole(user.role)) {
        await AdminAuditService.log({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: "ADMIN_LOGIN_FAILED",
          targetType: "USER",
          targetId: user.id,
          result: "FAILURE",
          metadata: { reason: failureReason },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
      }
      throw new AppError(
        401,
        "Unauthorized",
        "Invalid email or password."
      );
    }

    const isMatch = await verifyPassword(input.password, user.passwordHash);
    if (!isMatch) {
      await AdminAuditService.recordLoginAttempt({
        userId: user.id,
        email: user.email,
        role: user.role,
        success: false,
        failureReason: "WRONG_PASSWORD",
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      if (isAdminRole(user.role)) {
        await AdminAuditService.log({
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: "ADMIN_LOGIN_FAILED",
          targetType: "USER",
          targetId: user.id,
          result: "FAILURE",
          metadata: { reason: "WRONG_PASSWORD" },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
      }
      throw new AppError(
        401,
        "Unauthorized",
        "Invalid email or password."
      );
    }

    if (!user.isActive) {
      await AdminAuditService.recordLoginAttempt({
        userId: user.id,
        email: user.email,
        role: user.role,
        success: false,
        failureReason: "ACCOUNT_DEACTIVATED",
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      throw new AppError(
        403,
        "Forbidden",
        "This account has been deactivated. Please contact support."
      );
    }

    const accessToken = signAccessToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    const rawRefreshToken = generateRefreshTokenString();
    const tokenHash = hashToken(rawRefreshToken);
    const expiresAt = getRefreshTokenExpiresAt();

    await prisma.refreshToken.create({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt,
        deviceInfo: input.deviceInfo || "Mobile App",
        ipAddress: input.ipAddress || null,
        lastActiveAt: new Date(),
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await AdminAuditService.recordLoginAttempt({
      userId: user.id,
      email: user.email,
      role: user.role,
      success: true,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    if (isAdminRole(user.role)) {
      await AdminAuditService.log({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: "ADMIN_LOGIN_SUCCESS",
        targetType: "USER",
        targetId: user.id,
        result: "SUCCESS",
        metadata: { deviceInfo: input.deviceInfo || "Unknown" },
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
    }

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
    const adminPermissions = isAdminRole(user.role)
      ? [
          ...resolveEffectivePermissions(
            user.role,
            user.useCustomPermissions,
            user.customPermissions
          ),
        ]
      : undefined;

    await PresenceService.recordHeartbeat(user.id).catch(() => {});
    adminEventsBus.emitDomainEvent("USER_LOGIN");

    return {
      message: "Login successful",
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        ...(adminPermissions ? { adminPermissions } : {}),
        storagePlan: user.storagePlan,
        subscriptionStatus: user.subscriptionStatus,
        hasCloudAccess,
      },
    };
  }

  /**
   * Verifies Google OpenID Connect ID token, handles account linking or user provisioning,
   * and issues standard application JWT and rotating refresh tokens.
   */
  public static async googleAuth(input: GoogleAuthInput): Promise<GoogleAuthResponse> {
    const webClientId = env.GOOGLE_WEB_CLIENT_ID;
    if (!webClientId || webClientId.trim() === "") {
      throw new AppError(
        503,
        "ServiceUnavailable",
        "Google Sign-In is not configured on this server. GOOGLE_WEB_CLIENT_ID is missing from server configuration."
      );
    }

    const client = new OAuth2Client(webClientId);
    let payload;
    try {
      const ticket = await client.verifyIdToken({
        idToken: input.idToken,
        audience: webClientId,
      });
      payload = ticket.getPayload();
    } catch (err: any) {
      throw new AppError(
        401,
        "Unauthorized",
        `Invalid or expired Google ID token: ${err.message || "Token verification failed"}`
      );
    }

    if (!payload || !payload.sub || !payload.email) {
      throw new AppError(
        401,
        "Unauthorized",
        "Google ID token does not contain required user identity attributes."
      );
    }

    // Require verified email address from Google
    if (payload.email_verified === false) {
      throw new AppError(
        403,
        "Forbidden",
        "Your Google account email address is not verified. Please verify your email with Google."
      );
    }

    const googleId = payload.sub;
    const email = payload.email.toLowerCase().trim();
    const fullName = payload.name ? payload.name.trim() : null;
    const avatarUrl = payload.picture || null;

    // 1. Look up existing Google-linked user
    let user = await prisma.user.findUnique({
      where: { googleId },
    });

    if (!user) {
      // 2. Check if a user with this email already exists
      const existingByEmail = await prisma.user.findUnique({
        where: { email },
      });

      if (existingByEmail) {
        // SECURITY GATE: Prevent account hijacking.
        // If the account was registered with Email + Password, reject automatic merging.
        if (existingByEmail.passwordHash !== null && existingByEmail.passwordHash.length > 0) {
          throw new AppError(
            409,
            "Conflict",
            "An account with this email already exists using password authentication. To protect your account security, automatic account merging is prohibited. Please sign in with your email and password."
          );
        }

        // Existing account without password (e.g. prior OAuth registration): Link Google ID safely
        user = await prisma.user.update({
          where: { id: existingByEmail.id },
          data: {
            googleId,
            authProvider: "GOOGLE",
            avatarUrl: existingByEmail.avatarUrl || avatarUrl,
            fullName: existingByEmail.fullName || fullName,
          },
        });
      } else {
        // 3. Create a brand-new user record for this Google identity
        const now = new Date();
        const isLegalApproved = Boolean(env.LEGAL_DOCUMENTS_APPROVED);
        const termsVer = isLegalApproved
          ? AUTHORITATIVE_TERMS_VERSION
          : `${AUTHORITATIVE_TERMS_VERSION}-draft`;
        const privacyVer = isLegalApproved
          ? AUTHORITATIVE_PRIVACY_VERSION
          : `${AUTHORITATIVE_PRIVACY_VERSION}-draft`;

        user = await prisma.user.create({
          data: {
            email,
            googleId,
            authProvider: "GOOGLE",
            passwordHash: null, // Google-only account receives NO fake password
            fullName,
            avatarUrl,
            termsAcceptedAt: now,
            termsVersion: termsVer,
            privacyNoticeAckAt: now,
            privacyPolicyVersion: privacyVer,
            cloudAiConsent: false,
            marketingOptIn: false,
          },
        });

        // Record compliance audit log
        await prisma.consentAuditLog.createMany({
          data: [
            {
              userId: user.id,
              consentType: "TERMS_OF_SERVICE",
              status: "GRANTED",
              policyVersion: termsVer,
              purpose: "Acceptance of platform terms via Google Sign-In registration.",
              createdAt: now,
            },
            {
              userId: user.id,
              consentType: "PRIVACY_NOTICE_ACKNOWLEDGEMENT",
              status: "GRANTED",
              policyVersion: privacyVer,
              purpose: "Statutory acknowledgment of privacy notice via Google Sign-In registration.",
              createdAt: now,
            },
          ],
        });
      }
    } else {
      // User exists with googleId - update avatar or full name if missing
      if (!user.avatarUrl && avatarUrl) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { avatarUrl },
        });
      }
    }

    if (!user.isActive) {
      throw new AppError(
        403,
        "Forbidden",
        "This account has been deactivated. Please contact support."
      );
    }

    // 4. Issue standard JWT Access Token (15m) and rotating Refresh Token (7d)
    const accessToken = signAccessToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    const rawRefreshToken = generateRefreshTokenString();
    const tokenHash = hashToken(rawRefreshToken);
    const expiresAt = getRefreshTokenExpiresAt();

    await prisma.refreshToken.create({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt,
        deviceInfo: input.deviceInfo || "Mobile App (Google)",
        ipAddress: input.ipAddress || null,
        lastActiveAt: new Date(),
      },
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
    await PresenceService.recordHeartbeat(user.id).catch(() => {});
    adminEventsBus.emitDomainEvent("USER_LOGIN");

    const hasCloudAccess = isPaidPlan && !isExpired && status !== "FREE";

    return {
      message: "Google authentication successful",
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        storagePlan: user.storagePlan,
        subscriptionStatus: user.subscriptionStatus,
        hasCloudAccess,
        avatarUrl: user.avatarUrl,
        termsAcceptedAt: user.termsAcceptedAt,
        privacyNoticeAckAt: user.privacyNoticeAckAt,
        cloudAiConsent: user.cloudAiConsent,
        marketingOptIn: user.marketingOptIn,
        createdAt: user.createdAt,
      },
    };
  }

  /**
   * Validates the refresh token, performs atomic rotation, and issues a new token pair.
   */
  public static async refreshToken(rawRefreshToken: string): Promise<AuthTokensResponse> {
    const tokenHash = hashToken(rawRefreshToken);

    const existingToken = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existingToken) {
      throw new AppError(401, "Unauthorized", "Invalid or expired refresh token");
    }

    // Reuse detection: If a revoked token is used, revoke all tokens for this user family
    if (existingToken.revoked) {
      await prisma.refreshToken.updateMany({
        where: { userId: existingToken.userId },
        data: { revoked: true },
      });
      throw new AppError(401, "Unauthorized", "Refresh token has been revoked");
    }

    if (existingToken.expiresAt < new Date()) {
      throw new AppError(401, "Unauthorized", "Refresh token has expired");
    }

    if (!existingToken.user.isActive) {
      throw new AppError(401, "Unauthorized", "User account is invalid or deactivated");
    }

    const newRawRefreshToken = generateRefreshTokenString();
    const newHash = hashToken(newRawRefreshToken);
    const newExpiresAt = getRefreshTokenExpiresAt();

    const newAccessToken = signAccessToken({
      id: existingToken.user.id,
      email: existingToken.user.email,
      role: existingToken.user.role,
    });

    // Atomic transaction: invalidate old refresh token and create new one
    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: existingToken.id },
        data: { revoked: true },
      }),
      prisma.refreshToken.create({
        data: {
          tokenHash: newHash,
          userId: existingToken.userId,
          expiresAt: newExpiresAt,
        },
      }),
    ]);

    return {
      accessToken: newAccessToken,
      refreshToken: newRawRefreshToken,
    };
  }

  /**
   * Revokes the provided refresh token.
   */
  public static async logout(rawRefreshToken: string): Promise<{ message: string }> {
    const tokenHash = hashToken(rawRefreshToken);

    const record = await prisma.refreshToken.findUnique({
      where: { tokenHash },
    });

    if (record && !record.revoked) {
      await prisma.refreshToken.update({
        where: { id: record.id },
        data: { revoked: true },
      });

      const user = await prisma.user.findUnique({
        where: { id: record.userId },
        select: { id: true, email: true, role: true },
      });

      if (user) {
        await AdminAuditService.recordLoginAttempt({
          userId: user.id,
          email: user.email,
          role: user.role,
          success: true,
          failureReason: "LOGOUT",
          ipAddress: record.ipAddress,
        });
      }

      const remainingSessions = await prisma.refreshToken.count({
        where: {
          userId: record.userId,
          revoked: false,
          expiresAt: { gt: new Date() },
        },
      });

      if (remainingSessions === 0) {
        await PresenceService.markOffline(record.userId).catch(() => {});
      }
      adminEventsBus.emitDomainEvent("USER_LOGOUT");
    }

    return { message: "Logged out successfully" };
  }

  /**
   * Retrieves profile details for the authenticated user without sensitive credentials.
   */
  public static async getCurrentUser(userId: string): Promise<SafeUserProfile> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        useCustomPermissions: true,
        customPermissions: true,
        isActive: true,
        avatarUrl: true,
        preferences: true,
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionExpiresAt: true,
        storageQuotaBytes: true,
        storageUsedBytes: true,
        termsAcceptedAt: true,
        termsVersion: true,
        privacyNoticeAckAt: true,
        privacyPolicyVersion: true,
        cloudAiConsent: true,
        cloudAiConsentAt: true,
        marketingOptIn: true,
        marketingOptInAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(404, "NotFound", "User not found or inactive");
    }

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
      ...(isAdminRole(user.role)
        ? {
            adminPermissions: [
              ...resolveEffectivePermissions(
                user.role,
                user.useCustomPermissions,
                user.customPermissions
              ),
            ],
          }
        : {}),
      isActive: user.isActive,
      avatarUrl: user.avatarUrl,
      preferences: user.preferences,
      storagePlan: user.storagePlan,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
      storageQuotaBytes: Number(user.storageQuotaBytes),
      storageUsedBytes: Number(user.storageUsedBytes),
      hasCloudAccess,
      termsAcceptedAt: user.termsAcceptedAt,
      termsVersion: user.termsVersion,
      privacyNoticeAckAt: user.privacyNoticeAckAt,
      privacyPolicyVersion: user.privacyPolicyVersion,
      cloudAiConsent: user.cloudAiConsent,
      cloudAiConsentAt: user.cloudAiConsentAt,
      marketingOptIn: user.marketingOptIn,
      marketingOptInAt: user.marketingOptInAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  /**
   * Verifies current password and updates to new password.
   */
  public static async changePassword(
    userId: string,
    input: { oldPassword: string; newPassword: string }
  ): Promise<{ message: string }> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new AppError(404, "NotFound", "User not found");
    }

    if (!user.passwordHash) {
      throw new AppError(
        400,
        "BadRequest",
        "This account was registered with Google Sign-In and does not have a password set. Please use password reset to set a password."
      );
    }

    const isMatch = await verifyPassword(input.oldPassword, user.passwordHash);
    if (!isMatch) {
      throw new AppError(400, "BadRequest", "Current password does not match");
    }

    const newPasswordHash = await hashPassword(input.newPassword);

    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newPasswordHash },
    });

    return { message: "Password updated successfully" };
  }

  /**
   * Lists active sessions for the user.
   */
  public static async getSessions(
    userId: string,
    rawCurrentRefreshToken?: string
  ): Promise<any[]> {
    const currentHash = rawCurrentRefreshToken ? hashToken(rawCurrentRefreshToken) : null;

    const tokens = await prisma.refreshToken.findMany({
      where: {
        userId,
        revoked: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastActiveAt: "desc" },
    });

    return tokens.map((t) => ({
      id: t.id,
      deviceInfo: t.deviceInfo || "Mobile Device",
      ipAddress: t.ipAddress || "Local",
      createdAt: t.createdAt,
      lastActiveAt: t.lastActiveAt,
      isCurrent: currentHash ? t.tokenHash === currentHash : false,
    }));
  }

  /**
   * Revokes a specific active session.
   */
  public static async revokeSession(
    userId: string,
    sessionId: string
  ): Promise<{ message: string }> {
    const session = await prisma.refreshToken.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new AppError(404, "NotFound", "Session not found or already expired");
    }

    await prisma.refreshToken.update({
      where: { id: sessionId },
      data: { revoked: true },
    });

    return { message: "Session revoked successfully" };
  }

  /**
   * Revokes all active refresh tokens for the user.
   */
  public static async logoutAll(userId: string): Promise<{ message: string }> {
    await prisma.refreshToken.updateMany({
      where: { userId, revoked: false },
      data: { revoked: true },
    });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, role: true },
    });

    if (user) {
      await AdminAuditService.recordLoginAttempt({
        userId: user.id,
        email: user.email,
        role: user.role,
        success: true,
        failureReason: "LOGOUT",
      });
    }

    await PresenceService.markOffline(userId).catch(() => {});
    adminEventsBus.emitDomainEvent("USER_LOGOUT");

    return { message: "All sessions have been revoked successfully" };
  }

  private static readonly OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
  private static readonly OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
  private static readonly OTP_MAX_ATTEMPTS = 5;
  private static readonly RESET_TOKEN_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
  private static readonly GENERIC_FORGOT_PASSWORD_MESSAGE =
    "If an account with this email address exists, a 6-digit verification code has been sent.";

  private static getOtpHmacSecret(): string {
    const configured = env.OTP_HMAC_SECRET?.trim();
    if (env.NODE_ENV === "production") {
      if (!configured || configured.length < 32) {
        throw new AppError(
          500,
          "ConfigurationError",
          "OTP_HMAC_SECRET is required in production."
        );
      }
      return configured;
    }
    return configured || env.JWT_ACCESS_SECRET;
  }

  private static computeOtpHmac(normalizedEmail: string, otp: string): string {
    const secret = this.getOtpHmacSecret();
    return crypto
      .createHmac("sha256", secret)
      .update(`${normalizedEmail}:${otp}`)
      .digest("hex");
  }

  private static timingSafeEqualHex(a: string, b: string): boolean {
    try {
      const bufA = Buffer.from(a, "hex");
      const bufB = Buffer.from(b, "hex");
      if (bufA.length === 0 || bufA.length !== bufB.length) {
        return false;
      }
      return crypto.timingSafeEqual(bufA, bufB);
    } catch {
      return false;
    }
  }

  private static async cleanupExpiredPasswordResetRecords(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await prisma.$transaction([
        prisma.passwordResetOtp.deleteMany({
          where: {
            OR: [{ expiresAt: { lt: cutoff } }, { consumedAt: { lt: cutoff } }],
          },
        }),
        prisma.passwordResetToken.deleteMany({
          where: {
            OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { lt: cutoff } }],
          },
        }),
      ]);
    } catch {
      // Best-effort opportunistic cleanup
    }
  }

  /**
   * Generates and dispatches a single-use 6-digit Email OTP for password recovery.
   * Enforces uniform 60-second resend cooldown, 5-minute expiry, and generic anti-enumeration responses.
   */
  public static async forgotPassword(
    input: ForgotPasswordInput
  ): Promise<{ message: string }> {
    const normalizedEmail = input.email.trim().toLowerCase();
    await this.cleanupExpiredPasswordResetRecords();

    // Enforce 60-second resend cooldown uniformly before any user lookup
    const inCooldown = checkAndStartPasswordResetCooldown(
      normalizedEmail,
      this.getOtpHmacSecret(),
      this.OTP_RESEND_COOLDOWN_MS
    );
    if (inCooldown) {
      throw new AppError(
        429,
        "ResendCooldown",
        "Please wait 60 seconds before requesting another verification code."
      );
    }

    const user = await this.findUserByEmailNormalized(normalizedEmail);

    if (!user || !user.isActive) {
      return {
        message: this.GENERIC_FORGOT_PASSWORD_MESSAGE,
      };
    }

    const now = new Date();

    // Invalidate all previously active OTPs for this user
    await prisma.passwordResetOtp.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { consumedAt: now },
    });

    // Generate cryptographically secure 6-digit OTP and store only its HMAC verifier
    const rawOtp = crypto.randomInt(100000, 1000000).toString();
    const codeHash = this.computeOtpHmac(normalizedEmail, rawOtp);
    const expiresAt = new Date(now.getTime() + this.OTP_EXPIRY_MS);

    const createdOtp = await prisma.passwordResetOtp.create({
      data: {
        userId: user.id,
        normalizedEmail,
        codeHash,
        attempts: 0,
        expiresAt,
      },
    });

    const emailResult = await EmailService.sendPasswordResetOtpEmail(
      user.email,
      rawOtp
    );

    if (!emailResult.delivered) {
      await prisma.passwordResetOtp.update({
        where: { id: createdOtp.id },
        data: { consumedAt: new Date() },
      });
      throw new AppError(
        502,
        "EmailDeliveryFailed",
        "Unable to send verification email at this time. Please try again later."
      );
    }

    return {
      message: this.GENERIC_FORGOT_PASSWORD_MESSAGE,
    };
  }

  /**
   * Verifies a 6-digit Email OTP atomically, enforces 5-attempt limit and 5-minute expiry,
   * and issues a short-lived single-use password-reset token.
   */
  public static async verifyResetOtp(
    input: VerifyResetOtpInput
  ): Promise<{ message: string; resetToken: string }> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const otp = input.otp.trim();
    const now = new Date();

    const user = await this.findUserByEmailNormalized(normalizedEmail);

    if (!user || !user.isActive) {
      throw new AppError(400, "InvalidOtp", "Invalid or expired verification code.");
    }

    const otpRecord = await prisma.passwordResetOtp.findFirst({
      where: {
        userId: user.id,
        normalizedEmail,
        consumedAt: null,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!otpRecord) {
      throw new AppError(400, "InvalidOtp", "Invalid or expired verification code.");
    }

    if (otpRecord.expiresAt <= now) {
      await prisma.passwordResetOtp.updateMany({
        where: { id: otpRecord.id, consumedAt: null },
        data: { consumedAt: now },
      });
      throw new AppError(
        400,
        "OtpExpired",
        "Verification code has expired. Please request a new one."
      );
    }

    if (otpRecord.attempts >= this.OTP_MAX_ATTEMPTS) {
      await prisma.passwordResetOtp.updateMany({
        where: { id: otpRecord.id, consumedAt: null },
        data: { consumedAt: now },
      });
      throw new AppError(
        429,
        "OtpAttemptsExceeded",
        "Maximum verification attempts exceeded. Please request a new code."
      );
    }

    const expectedHash = this.computeOtpHmac(normalizedEmail, otp);
    const isMatch = this.timingSafeEqualHex(otpRecord.codeHash, expectedHash);

    if (!isMatch) {
      const updated = await prisma.passwordResetOtp.update({
        where: { id: otpRecord.id },
        data: { attempts: { increment: 1 } },
      });

      if (updated.attempts >= this.OTP_MAX_ATTEMPTS) {
        await prisma.passwordResetOtp.updateMany({
          where: { id: otpRecord.id, consumedAt: null },
          data: { consumedAt: now },
        });
        throw new AppError(
          429,
          "OtpAttemptsExceeded",
          "Maximum verification attempts exceeded. Please request a new code."
        );
      }

      throw new AppError(400, "InvalidOtp", "Invalid verification code.");
    }

    // Atomic single-use OTP consumption prevents concurrent reuse
    const consumed = await prisma.passwordResetOtp.updateMany({
      where: {
        id: otpRecord.id,
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: this.OTP_MAX_ATTEMPTS },
      },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      throw new AppError(
        400,
        "InvalidOtp",
        "Verification code has already been used or expired."
      );
    }

    // Invalidate any prior unused reset tokens for this user
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, used: false },
      data: { used: true, usedAt: now },
    });

    const rawResetToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawResetToken);
    const resetExpiresAt = new Date(now.getTime() + this.RESET_TOKEN_EXPIRY_MS);

    await prisma.passwordResetToken.create({
      data: {
        tokenHash,
        userId: user.id,
        expiresAt: resetExpiresAt,
      },
    });

    return {
      message: "Verification code verified successfully.",
      resetToken: rawResetToken,
    };
  }

  /**
   * Validates the short-lived single-use reset token, updates password,
   * and revokes all active refresh tokens.
   */
  public static async resetPassword(
    input: ResetPasswordInput
  ): Promise<{ message: string }> {
    const now = new Date();
    const tokenHash = hashToken(input.resetToken.trim());

    const tokenRecord = await prisma.passwordResetToken.findFirst({
      where: { tokenHash },
      include: { user: { select: { id: true, isActive: true } } },
      orderBy: { createdAt: "desc" },
    });

    if (!tokenRecord || !tokenRecord.user?.isActive) {
      throw new AppError(400, "InvalidResetToken", "Invalid or expired reset token.");
    }

    if (tokenRecord.used) {
      throw new AppError(
        400,
        "InvalidResetToken",
        "This reset token has already been used. Please verify a new code."
      );
    }

    if (tokenRecord.expiresAt <= now) {
      throw new AppError(
        400,
        "ResetTokenExpired",
        "This reset token has expired. Please request a new verification code."
      );
    }

    const newPasswordHash = await hashPassword(input.newPassword);

    // Atomic transaction: consume reset token once, revoke all refresh tokens, update password
    await prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: tokenRecord.id,
          used: false,
          expiresAt: { gt: now },
        },
        data: { used: true, usedAt: now },
      });

      if (consumed.count !== 1) {
        throw new AppError(
          400,
          "InvalidResetToken",
          "This reset token has already been used or expired."
        );
      }

      await tx.refreshToken.updateMany({
        where: { userId: tokenRecord.userId, revoked: false },
        data: { revoked: true },
      });

      await tx.user.update({
        where: { id: tokenRecord.userId },
        data: { passwordHash: newPasswordHash },
      });
    });

    return {
      message: "Password has been reset successfully. Please log in with your new password.",
    };
  }

  /**
   * Updates or withdraws Cloud AI processing consent for the authenticated user,
   * recording an immutable audit entry in ConsentAuditLog.
   */
  public static async updateCloudAiConsent(userId: string, consent: boolean) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, isActive: true },
    });

    if (!user || !user.isActive) {
      throw new AppError(404, "UserNotFound", "User account does not exist or is inactive");
    }

    const [updatedUser] = await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          cloudAiConsent: consent,
          cloudAiConsentAt: consent ? new Date() : null,
        },
        select: {
          id: true,
          email: true,
          cloudAiConsent: true,
          cloudAiConsentAt: true,
        },
      }),
      prisma.consentAuditLog.create({
        data: {
          userId: user.id,
          consentType: "CLOUD_AI_PROCESSING",
          status: consent ? "GRANTED" : "WITHDRAWN",
          policyVersion: "1.0.0",
          purpose: consent
            ? "User granted Cloud AI processing consent via Account Settings"
            : "User revoked Cloud AI processing consent via Account Settings",
        },
      }),
    ]);

    return {
      cloudAiConsent: updatedUser.cloudAiConsent,
      cloudAiConsentAt: updatedUser.cloudAiConsentAt,
      message: consent
        ? "Cloud AI processing consent granted."
        : "Cloud AI processing consent withdrawn successfully.",
    };
  }
}
