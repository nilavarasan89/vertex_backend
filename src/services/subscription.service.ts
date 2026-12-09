import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import { SUBSCRIPTION_PLANS, SubscriptionPlanConfig } from "../config/subscription-plans";

export interface CheckoutResult {
  orderId: string;
  planId: string;
  planName: string;
  amount: number;
  amountPaise: number;
  currency: string;
  paymentProvider: string;
  keyId: string | null;
  isGatewayConfigured: boolean;
  notes?: Record<string, string>;
}

export interface SubscriptionInfoResult {
  subscriptionPlan: string;
  subscriptionStatus: string;
  subscriptionStartDate: string | null;
  subscriptionEndDate: string | null;
  storageQuotaBytes: number;
  storageUsedBytes: number;
  storageRemainingBytes: number;
  storageUsagePercentage: number;
  paymentProvider: string | null;
  paymentReference: string | null;
  hasCloudAccess: boolean;
  isExpired: boolean;
  daysRemaining: number;
  documentCount: number;
}

export class SubscriptionService {
  /**
   * Retrieves all available subscription plans.
   */
  public static getPlans(): SubscriptionPlanConfig[] {
    return Object.values(SUBSCRIPTION_PLANS);
  }

  /**
   * Retrieves active subscription details for the authenticated user.
   */
  public static async getUserSubscription(userId: string): Promise<SubscriptionInfoResult> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        storagePlan: true,
        subscriptionStatus: true,
        subscriptionStartDate: true,
        subscriptionEndDate: true,
        subscriptionExpiresAt: true,
        storageQuotaBytes: true,
        storageUsedBytes: true,
        paymentProvider: true,
        paymentReference: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, "Unauthorized", "User not found or inactive");
    }

    const documentCount = await prisma.document.count({
      where: { userId },
    });

    const now = new Date();
    const effectiveExpiresAt = user.subscriptionEndDate || user.subscriptionExpiresAt;
    let status = (user.subscriptionStatus || "FREE").toUpperCase();

    // Check on-the-fly expiration
    let isExpired = false;
    if (status !== "FREE") {
      if (effectiveExpiresAt && effectiveExpiresAt < now) {
        isExpired = true;
        if (status === "ACTIVE") {
          status = "EXPIRED";
          // Update status in background to keep database synced
          await prisma.user.update({
            where: { id: userId },
            data: { subscriptionStatus: "EXPIRED" },
          }).catch(() => {});
        }
      }
    }

    const hasCloudAccess =
      status !== "FREE" &&
      !isExpired &&
      (status === "ACTIVE" || (status === "CANCELLED" && effectiveExpiresAt !== null && effectiveExpiresAt >= now));

    const quota = Number(user.storageQuotaBytes);
    const used = Number(user.storageUsedBytes);
    const remaining = Math.max(0, quota - used);
    const percentage = quota > 0 ? Number(((used / quota) * 100).toFixed(2)) : 0;

    let daysRemaining = 0;
    if (effectiveExpiresAt && effectiveExpiresAt > now) {
      daysRemaining = Math.max(0, Math.ceil((effectiveExpiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
    }

    return {
      subscriptionPlan: user.storagePlan || "FREE",
      subscriptionStatus: status,
      subscriptionStartDate: user.subscriptionStartDate ? user.subscriptionStartDate.toISOString() : null,
      subscriptionEndDate: effectiveExpiresAt ? effectiveExpiresAt.toISOString() : null,
      storageQuotaBytes: quota,
      storageUsedBytes: used,
      storageRemainingBytes: remaining,
      storageUsagePercentage: percentage,
      paymentProvider: user.paymentProvider,
      paymentReference: user.paymentReference,
      hasCloudAccess,
      isExpired,
      daysRemaining,
      documentCount,
    };
  }

  /**
   * Initializes a checkout session / order for a paid subscription plan.
   */
  public static async createCheckout(
    userId: string,
    planId: string,
    provider: string = "RAZORPAY"
  ): Promise<CheckoutResult> {
    const plan = SUBSCRIPTION_PLANS[planId];
    if (!plan || plan.id === "FREE") {
      throw new AppError(400, "BadRequest", "Invalid subscription plan selected for checkout");
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new AppError(401, "Unauthorized", "User not found");
    }

    const razorpayKeyId = process.env.RAZORPAY_KEY_ID?.trim() || null;
    const razorpayKeySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || null;
    const isGatewayConfigured = Boolean(razorpayKeyId && razorpayKeySecret);

    // Generate unique order ID
    const randomHex = crypto.randomBytes(6).toString("hex");
    const orderId = `order_vtx_${Date.now()}_${randomHex}`;

    // Record the pending transaction
    await prisma.subscriptionTransaction.create({
      data: {
        userId,
        planId: plan.id,
        planName: plan.name,
        billingCycle: plan.billingCycle,
        amount: plan.price,
        currency: plan.currency,
        status: "PENDING",
        orderId,
        paymentProvider: provider,
        notes: JSON.stringify({
          planId: plan.id,
          userEmail: user.email,
          storageQuotaBytes: plan.storageQuotaBytes,
          durationDays: plan.durationDays,
        }),
      },
    });

    return {
      orderId,
      planId: plan.id,
      planName: plan.name,
      amount: plan.price,
      amountPaise: plan.pricePaise,
      currency: plan.currency,
      paymentProvider: provider,
      keyId: razorpayKeyId,
      isGatewayConfigured,
      notes: {
        plan: plan.name,
        email: user.email,
      },
    };
  }

  /**
   * Verifies the payment and atomically activates the subscription in a database transaction.
   */
  public static async verifyPayment(
    userId: string,
    payload: {
      orderId: string;
      paymentId: string;
      signature: string;
      sandboxVerification?: boolean;
    }
  ): Promise<SubscriptionInfoResult> {
    const { orderId, paymentId, signature, sandboxVerification } = payload;

    if (!orderId || !paymentId) {
      throw new AppError(400, "BadRequest", "orderId and paymentId are required");
    }

    // Retrieve pending transaction
    const transaction = await prisma.subscriptionTransaction.findUnique({
      where: { orderId },
    });

    if (!transaction) {
      throw new AppError(404, "NotFound", "Order not found or invalid");
    }

    if (transaction.userId !== userId) {
      throw new AppError(403, "Forbidden", "This order does not belong to the authenticated user");
    }

    if (transaction.status === "SUCCESS") {
      // Idempotent return if already processed
      return this.getUserSubscription(userId);
    }

    const plan = SUBSCRIPTION_PLANS[transaction.planId];
    if (!plan) {
      throw new AppError(400, "BadRequest", "Plan associated with transaction is invalid");
    }

    const razorpaySecret = process.env.RAZORPAY_KEY_SECRET?.trim();

    // Verification check:
    if (razorpaySecret && !sandboxVerification) {
      const generatedSignature = crypto
        .createHmac("sha256", razorpaySecret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");

      if (generatedSignature !== signature) {
        await prisma.subscriptionTransaction.update({
          where: { orderId },
          data: { status: "FAILED" },
        });
        throw new AppError(400, "BadRequest", "Invalid payment signature verification failed");
      }
    } else {
      // In development or test sandbox mode
      const isTestEnv =
        process.env.NODE_ENV === "test" ||
        process.env.NODE_ENV === "development" ||
        sandboxVerification === true;

      if (!isTestEnv && !razorpaySecret) {
        throw new AppError(
          500,
          "PaymentConfigurationError",
          "Payment gateway secret is not configured on the server"
        );
      }
    }

    const now = new Date();
    const expiryDate = new Date(now.getTime() + plan.durationDays * 24 * 60 * 60 * 1000);

    // Atomically activate subscription and update transaction
    await prisma.$transaction([
      prisma.subscriptionTransaction.update({
        where: { orderId },
        data: {
          status: "SUCCESS",
          paymentId,
          paymentSignature: signature || "VERIFIED",
          updatedAt: now,
        },
      }),
      prisma.user.update({
        where: { id: userId },
        data: {
          storagePlan: plan.id,
          subscriptionStatus: "ACTIVE",
          storageQuotaBytes: BigInt(plan.storageQuotaBytes),
          subscriptionStartDate: now,
          subscriptionEndDate: expiryDate,
          subscriptionExpiresAt: expiryDate,
          paymentProvider: transaction.paymentProvider,
          paymentReference: paymentId,
        },
      }),
    ]);

    return this.getUserSubscription(userId);
  }

  /**
   * Cancels recurring subscription. Retains access until the already paid period ends.
   */
  public static async cancelSubscription(
    userId: string,
    _reason?: string
  ): Promise<SubscriptionInfoResult> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new AppError(401, "Unauthorized", "User not found");
    }

    if (user.subscriptionStatus === "FREE") {
      throw new AppError(400, "BadRequest", "Free plan accounts cannot be cancelled");
    }

    if (user.subscriptionStatus === "CANCELLED") {
      throw new AppError(400, "BadRequest", "Subscription is already cancelled");
    }

    await prisma.user.update({
      where: { id: userId },
      data: {
        subscriptionStatus: "CANCELLED",
      },
    });

    return this.getUserSubscription(userId);
  }

  /**
   * Retrieves transaction / billing history for the user.
   */
  public static async getHistory(userId: string) {
    const transactions = await prisma.subscriptionTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return transactions.map((t) => ({
      id: t.id,
      orderId: t.orderId,
      planId: t.planId,
      planName: t.planName,
      billingCycle: t.billingCycle,
      amount: t.amount,
      currency: t.currency,
      status: t.status,
      paymentId: t.paymentId,
      paymentProvider: t.paymentProvider,
      createdAt: t.createdAt.toISOString(),
    }));
  }
}
