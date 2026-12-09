import { Request, Response, NextFunction } from "express";
import crypto from "crypto";

export interface RateLimitRecord {
  count: number;
  resetTime: number;
}

export interface IRateLimitStore {
  get(key: string): RateLimitRecord | undefined;
  increment(key: string, windowMs: number): RateLimitRecord;
  reset(key: string): void;
  clear(): void;
  cleanup(): void;
}

/**
 * High-performance in-memory Rate Limit store.
 * Suitable for single-instance or containerized Node.js services.
 * For distributed multi-instance deployments (e.g. horizontally autoscaled Render services),
 * see RedisRateLimitStore in the documentation.
 */
export class MemoryRateLimitStore implements IRateLimitStore {
  private hits = new Map<string, RateLimitRecord>();
  private cleanupTimer: NodeJS.Timeout;

  constructor(cleanupIntervalMs = 5 * 60 * 1000) {
    this.cleanupTimer = setInterval(() => this.cleanup(), cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  public get(key: string): RateLimitRecord | undefined {
    const record = this.hits.get(key);
    if (!record) return undefined;
    if (record.resetTime <= Date.now()) {
      this.hits.delete(key);
      return undefined;
    }
    return record;
  }

  public increment(key: string, windowMs: number): RateLimitRecord {
    const now = Date.now();
    let record = this.hits.get(key);
    if (!record || record.resetTime <= now) {
      record = {
        count: 1,
        resetTime: now + windowMs,
      };
    } else {
      record = {
        count: record.count + 1,
        resetTime: record.resetTime,
      };
    }
    this.hits.set(key, record);
    return record;
  }

  public reset(key: string): void {
    this.hits.delete(key);
  }

  public clear(): void {
    this.hits.clear();
  }

  public cleanup(): void {
    const now = Date.now();
    for (const [key, record] of this.hits.entries()) {
      if (record.resetTime <= now) {
        this.hits.delete(key);
      }
    }
  }
}

export const defaultRateLimitStore = new MemoryRateLimitStore();

/**
 * Normalizes an email address and produces a 16-character SHA-256 hex digest.
 * This ensures:
 * 1. Emails are normalized (lowercase, trimmed) to prevent case-variation bypass.
 * 2. Cleartext PII emails are NEVER stored in keys, logs, or memory dumps.
 */
export function hashEmailForRateLimit(email?: string): string {
  const normalized = (email || "").trim().toLowerCase();
  if (!normalized) return "anonymous";
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

/**
 * Safely resolves the true client IP address.
 * When Express 'trust proxy' is enabled, req.ip correctly resolves the client IP
 * from the X-Forwarded-For header set by reverse proxies like Render.
 */
export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

/**
 * Resets the account-based failure counter for a specific email on successful login.
 */
export function resetAccountLoginAttempts(email: string): void {
  if (!email || typeof email !== "string") return;
  const key = `login:account:${hashEmailForRateLimit(email)}`;
  defaultRateLimitStore.reset(key);
}

/**
 * Resets the entire rate limit store (used in test setup/teardown).
 */
export function resetRateLimitStore(): void {
  defaultRateLimitStore.clear();
}

/**
 * Computes a keyed HMAC-SHA256 digest of a normalized email for cooldown keys,
 * ensuring raw email addresses are never stored in rate-limit memory.
 */
export function getPasswordResetCooldownKey(email: string, hmacKey: string): string {
  const normalized = (email || "").trim().toLowerCase();
  const digest = crypto
    .createHmac("sha256", hmacKey)
    .update(`pw_cooldown:${normalized}`)
    .digest("hex")
    .slice(0, 24);
  return `pw_cooldown:${digest}`;
}

/**
 * Checks and records a uniform 60-second resend cooldown for password-reset requests.
 * Returns true if the request is currently in cooldown (and must be rejected with 429).
 */
export function checkAndStartPasswordResetCooldown(
  email: string,
  hmacKey: string,
  cooldownMs = 60 * 1000
): boolean {
  const key = getPasswordResetCooldownKey(email, hmacKey);
  const existing = defaultRateLimitStore.get(key);
  if (existing) {
    return true;
  }
  defaultRateLimitStore.increment(key, cooldownMs);
  return false;
}

/**
 * Clears the password-reset resend cooldown for a specific email (used in tests).
 */
export function resetPasswordResetCooldown(email: string, hmacKey: string): void {
  defaultRateLimitStore.reset(getPasswordResetCooldownKey(email, hmacKey));
}

/**
 * Determines if rate limiting should be skipped.
 * In test mode (NODE_ENV === 'test'), rate limits are skipped UNLESS
 * explicitly requested via x-test-rate-limit header or TEST_RATE_LIMITS env var.
 */
export const shouldSkipInTest = (req: Request): boolean => {
  if (process.env.NODE_ENV === "test") {
    return req.headers["x-test-rate-limit"] !== "true" && process.env.TEST_RATE_LIMITS !== "true";
  }
  return false;
};

export interface RateLimiterOptions {
  windowMs: number;
  max: number | ((req: Request) => number);
  message: string;
  keyGenerator?: (req: Request) => string | undefined;
  skip?: (req: Request) => boolean;
  store?: IRateLimitStore;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = options.store || defaultRateLimitStore;

  return (req: Request, res: Response, next: NextFunction): void => {
    if (options.skip && options.skip(req)) {
      return next();
    }

    const key = options.keyGenerator
      ? options.keyGenerator(req)
      : (req as any).user?.id || getClientIp(req);

    // If keyGenerator returned undefined (e.g. no account in request), proceed to next middleware
    if (!key) {
      return next();
    }

    const maxRequests = typeof options.max === "function" ? options.max(req) : options.max;
    const now = Date.now();
    const record = store.increment(key, options.windowMs);

    const remaining = Math.max(0, maxRequests - record.count);
    const resetSeconds = Math.ceil((record.resetTime - now) / 1000);

    res.setHeader("RateLimit-Limit", maxRequests);
    res.setHeader("RateLimit-Remaining", remaining);
    res.setHeader("RateLimit-Reset", resetSeconds);

    if (record.count > maxRequests) {
      res.setHeader("Retry-After", resetSeconds);
      res.status(429).json({
        error: "RateLimitExceeded",
        message: options.message,
        retryAfterSeconds: resetSeconds,
      });
      return;
    }

    next();
  };
}

/**
 * 1. Global API rate limiter: 300 requests per 15 minutes per IP/User.
 * Protects server capacity while allowing standard client traffic.
 */
export const globalApiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: "Too many requests from this IP or user. Please try again after 15 minutes.",
  skip: (req) => req.path.startsWith("/api/health") || shouldSkipInTest(req),
});

/**
 * 2. Login IP Rate Limiter: Independent network-level protection for POST /login.
 * Allows max 20 login attempts per IP per 15 minutes across all accounts.
 * Prevents single-source dictionary attacks and rotating account credential stuffing.
 */
export const loginIpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many login attempts from this network. Please try again after 15 minutes.",
  keyGenerator: (req) => `login:ip:${getClientIp(req)}`,
  skip: shouldSkipInTest,
});

/**
 * 3. Login Account Rate Limiter: Independent account-level protection for POST /login.
 * Allows max 5 attempts per normalized account per 15 minutes across any IP address.
 * Prevents distributed botnet brute-forcing of a single user account.
 * Keyed using an anonymized SHA-256 hash of the normalized email.
 */
export const loginAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many login attempts for this account. Please try again after 15 minutes.",
  keyGenerator: (req) => {
    const email = req.body?.email;
    if (!email || typeof email !== "string" || !email.trim()) {
      return undefined; // Let schema validator return 400
    }
    return `login:account:${hashEmailForRateLimit(email)}`;
  },
  skip: shouldSkipInTest,
});

/**
 * 4. Registration Rate Limiter: Targeted protection for POST /register.
 * Allows max 10 account creations per IP per 60 minutes.
 * Prevents automated account creation spam and resource exhaustion.
 */
export const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: "Too many registration attempts from this network. Please try again later.",
  keyGenerator: (req) => `register:ip:${getClientIp(req)}`,
  skip: shouldSkipInTest,
});

/**
 * 5. Password Reset Request Limiter: Targeted protection for POST /forgot-password.
 * Allows max 5 reset email requests per 15 minutes per IP and normalized account.
 * Prevents inbox flooding and email enumeration.
 */
export const passwordResetRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many password reset requests. Please try again after 15 minutes.",
  keyGenerator: (req) => {
    const email = req.body?.email;
    const emailHash = email && typeof email === "string" ? hashEmailForRateLimit(email) : "none";
    return `pw_req:${getClientIp(req)}:${emailHash}`;
  },
  skip: shouldSkipInTest,
});

/**
 * 6. Password Reset Submission Limiter: Targeted protection for POST /reset-password.
 * Allows max 5 reset code submission attempts per IP per 15 minutes.
 * Prevents brute-forcing short numeric reset codes.
 */
export const passwordResetSubmitLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many password reset attempts. Please try again after 15 minutes.",
  keyGenerator: (req) => `pw_reset:${getClientIp(req)}`,
  skip: shouldSkipInTest,
});

/**
 * 6b. Password Reset OTP Verification Limiter: Targeted protection for POST /verify-reset-otp.
 * Allows max 10 OTP verification requests per 15 minutes per IP and normalized account.
 */
export const passwordResetVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many OTP verification attempts. Please try again after 15 minutes.",
  keyGenerator: (req) => {
    const email = req.body?.email;
    const emailHash = email && typeof email === "string" ? hashEmailForRateLimit(email) : "none";
    return `pw_verify:${getClientIp(req)}:${emailHash}`;
  },
  skip: shouldSkipInTest,
});

/**
 * 7. Legacy alias for backwards compatibility.
 */
export const authRateLimiter = loginIpLimiter;

/**
 * 8. File Conversion & Transformation rate limiter:
 * 40 conversions / 15 min for Free users, 200 conversions / 15 min for Subscribers.
 */
export const conversionRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: (req) => {
    const user = (req as any).user;
    if (user?.storagePlan === "SUBSCRIPTION" || user?.subscriptionStatus === "ACTIVE") {
      return 200;
    }
    return 40;
  },
  message: "Conversion rate limit reached. Please wait a few minutes or upgrade your plan.",
  keyGenerator: (req) => `conv:${(req as any).user?.id || getClientIp(req)}`,
  skip: shouldSkipInTest,
});
