import crypto from "crypto";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../errors/app-error";
import { SUBSCRIPTION_PLANS } from "../../config/subscription-plans";
import { razorpayConfig, getRazorpayInstance } from "../../config/razorpay";

export interface CreateOrderResult {
  orderId: string;
  amount: number; // in paise
  amountRupees: number;
  currency: string;
  keyId: string | null;
  planId: string;
  planName: string;
  isGatewayConfigured: boolean;
  receipt: string;
  notes?: Record<string, any>;
}

export interface PaymentVerificationResult {
  success: boolean;
  message: string;
  payment: {
    id: string;
    orderId: string;
    paymentId: string | null;
    amount: number;
    currency: string;
    status: string;
    planId: string | null;
    planName: string | null;
    billingCycle: string | null;
    createdAt: string;
    updatedAt: string;
  };
  subscription?: {
    status: string;
    plan: string;
    expiresAt: string | null;
    storageQuotaBytes: number;
    hasCloudAccess: boolean;
  };
}

export class PaymentService {
  /**
   * 1. Creates a Razorpay order and saves a PENDING payment record.
   * Calculates the amount strictly on the server based on the validated plan.
   */
  public static async createOrder(
    userId: string,
    planId: string,
    clientNotes?: Record<string, string>
  ): Promise<CreateOrderResult> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, "Unauthorized", "User account is not found or is inactive");
    }

    const plan = SUBSCRIPTION_PLANS[planId];
    if (!plan || plan.id === "FREE") {
      throw new AppError(400, "BadRequest", "Invalid plan selected for payment order");
    }

    const receipt = `rcpt_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const amountPaise = plan.pricePaise;
    const currency = plan.currency;

    let orderId: string;
    const razorpay = getRazorpayInstance();

    if (razorpay) {
      try {
        const rzpOrder = await razorpay.orders.create({
          amount: amountPaise,
          currency,
          receipt,
          notes: {
            userId: user.id,
            email: user.email,
            planId: plan.id,
            planName: plan.name,
            ...(clientNotes || {}),
          },
        });
        orderId = rzpOrder.id;
      } catch (err: any) {
        console.error("Razorpay order creation error:", err);
        throw new AppError(
          502,
          "PaymentGatewayError",
          err?.error?.description || err?.message || "Failed to create order with Razorpay"
        );
      }
    } else {
      // In development / test mode when Razorpay credentials are not yet populated
      const randomHex = crypto.randomBytes(6).toString("hex");
      orderId = `order_test_${Date.now()}_${randomHex}`;
    }

    // Save PENDING payment record in database
    await prisma.payment.create({
      data: {
        userId: user.id,
        orderId,
        amount: amountPaise,
        currency,
        status: "PENDING",
        planId: plan.id,
        planName: plan.name,
        billingCycle: plan.billingCycle,
        receipt,
        notes: {
          planId: plan.id,
          planName: plan.name,
          userEmail: user.email,
          ...(clientNotes || {}),
        },
      },
    });

    // Also keep SubscriptionTransaction table in sync for backward compatibility
    await prisma.subscriptionTransaction.upsert({
      where: { orderId },
      update: {},
      create: {
        userId: user.id,
        planId: plan.id,
        planName: plan.name,
        billingCycle: plan.billingCycle,
        amount: plan.price,
        currency: plan.currency,
        status: "PENDING",
        orderId,
        paymentProvider: "RAZORPAY",
        notes: JSON.stringify({ receipt, planId: plan.id }),
      },
    }).catch(() => {});

    return {
      orderId,
      amount: amountPaise,
      amountRupees: plan.price,
      currency,
      keyId: razorpayConfig.keyId || null,
      planId: plan.id,
      planName: plan.name,
      isGatewayConfigured: razorpayConfig.isConfigured,
      receipt,
      notes: {
        planId: plan.id,
        planName: plan.name,
        userEmail: user.email,
      },
    };
  }

  /**
   * 2. Verifies payment signature, confirms capture with Razorpay, and updates status.
   * Atomically activates subscription plan and storage quota.
   */
  public static async verifyPayment(
    userId: string,
    params: {
      orderId: string;
      paymentId: string;
      signature: string;
    }
  ): Promise<PaymentVerificationResult> {
    const { orderId, paymentId, signature } = params;

    // 1. Fetch payment record
    const payment = await prisma.payment.findUnique({
      where: { orderId },
    });

    if (!payment) {
      throw new AppError(404, "NotFound", "Payment order record not found");
    }

    // 2. Cross-user verification
    if (payment.userId !== userId) {
      throw new AppError(403, "Forbidden", "This payment order does not belong to the authenticated user");
    }

    // 3. Idempotency check: If already CAPTURED, return without duplicating action
    if (payment.status === "CAPTURED") {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      return {
        success: true,
        message: "Payment has already been processed and verified",
        payment: {
          id: payment.id,
          orderId: payment.orderId,
          paymentId: payment.paymentId,
          amount: payment.amount,
          currency: payment.currency,
          status: payment.status,
          planId: payment.planId,
          planName: payment.planName,
          billingCycle: payment.billingCycle,
          createdAt: payment.createdAt.toISOString(),
          updatedAt: payment.updatedAt.toISOString(),
        },
        subscription: user
          ? {
              status: user.subscriptionStatus,
              plan: user.storagePlan,
              expiresAt: user.subscriptionEndDate ? user.subscriptionEndDate.toISOString() : null,
              storageQuotaBytes: Number(user.storageQuotaBytes),
              hasCloudAccess: user.subscriptionStatus === "ACTIVE",
            }
          : undefined,
      };
    }

    const plan = payment.planId ? SUBSCRIPTION_PLANS[payment.planId] : null;
    if (!plan) {
      throw new AppError(400, "BadRequest", "Plan associated with payment order is invalid");
    }

    // 4. Verify HMAC SHA-256 signature
    const isProduction = process.env.NODE_ENV === "production";
    const razorpaySecret = razorpayConfig.keySecret;

    // Fail closed in production if credentials are not configured
    if (isProduction && !razorpayConfig.isConfigured) {
      throw new AppError(
        500,
        "PaymentConfigurationError",
        "Payment gateway is not configured on the production server"
      );
    }

    // Require signature verification whenever secret is configured
    if (razorpaySecret) {
      if (!signature || typeof signature !== "string" || !signature.trim()) {
        await prisma.payment.update({
          where: { orderId },
          data: {
            status: "FAILED",
            paymentId,
            errorMessage: "Payment signature missing or invalid",
          },
        });
        throw new AppError(400, "BadRequest", "Payment signature is required for verification");
      }

      const expectedSignature = crypto
        .createHmac("sha256", razorpaySecret)
        .update(`${orderId}|${paymentId}`)
        .digest("hex");

      const expectedBuffer = Buffer.from(expectedSignature, "utf8");
      const actualBuffer = Buffer.from(signature.trim(), "utf8");

      let isSignatureValid = false;
      if (expectedBuffer.length === actualBuffer.length) {
        isSignatureValid = crypto.timingSafeEqual(expectedBuffer, actualBuffer);
      }

      if (!isSignatureValid) {
        await prisma.payment.update({
          where: { orderId },
          data: {
            status: "FAILED",
            paymentId,
            errorMessage: "HMAC SHA-256 payment signature verification failed",
          },
        });
        throw new AppError(400, "BadRequest", "Invalid payment signature verification failed");
      }

      // Check payment capture status with Razorpay
      const razorpay = getRazorpayInstance();
      const isTestOrDev = process.env.NODE_ENV === "test" || process.env.NODE_ENV === "development";
      const isSyntheticTestPayment = isTestOrDev && !isProduction && paymentId.startsWith("pay_test_");

      if (razorpay && !isSyntheticTestPayment) {
        try {
          const rzpPayment: any = await razorpay.payments.fetch(paymentId);

          // Verify amount and currency match
          if (rzpPayment.amount !== payment.amount || rzpPayment.currency !== payment.currency) {
            throw new AppError(
              400,
              "BadRequest",
              "Payment amount or currency mismatch with stored order record"
            );
          }

          if (rzpPayment.order_id !== orderId) {
            throw new AppError(400, "BadRequest", "Payment order ID mismatch with stored record");
          }

          if (rzpPayment.status !== "captured" && rzpPayment.status !== "authorized") {
            throw new AppError(
              400,
              "BadRequest",
              `Payment is in invalid state: ${rzpPayment.status}`
            );
          }

          if (rzpPayment.status === "authorized") {
            try {
              await razorpay.payments.capture(paymentId, payment.amount, payment.currency);
            } catch (captureErr: any) {
              console.warn("Manual capture attempt notice:", captureErr?.message);
            }
          }
        } catch (fetchErr: any) {
          if (fetchErr instanceof AppError) throw fetchErr;
          console.error("Razorpay payment fetch error:", fetchErr);
          throw new AppError(
            502,
            "PaymentGatewayError",
            fetchErr?.error?.description || "Failed to verify payment status with Razorpay"
          );
        }
      }
    } else {
      // Secret is NOT configured: only strictly allowed in non-production test mode with explicit flag
      const allowTestBypass =
        process.env.NODE_ENV === "test" &&
        process.env.ALLOW_TEST_PAYMENT_BYPASS === "true";

      if (!allowTestBypass) {
        throw new AppError(
          500,
          "PaymentConfigurationError",
          "Payment gateway secret is not configured on the server"
        );
      }
    }

    // 5. Update Payment and User atomically
    const now = new Date();
    const expiryDate = new Date(now.getTime() + plan.durationDays * 24 * 60 * 60 * 1000);

    const [updatedPayment, updatedUser] = await prisma.$transaction([
      prisma.payment.update({
        where: { orderId },
        data: {
          status: "CAPTURED",
          paymentId,
          signature: signature || "VERIFIED",
          paymentMethod: "RAZORPAY",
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
          paymentProvider: "RAZORPAY",
          paymentReference: paymentId,
        },
      }),
    ]);

    // Keep subscription transaction updated as well
    await prisma.subscriptionTransaction.updateMany({
      where: { orderId },
      data: {
        status: "SUCCESS",
        paymentId,
        paymentSignature: signature || "VERIFIED",
        updatedAt: now,
      },
    }).catch(() => {});

    return {
      success: true,
      message: "Payment verified successfully and plan activated",
      payment: {
        id: updatedPayment.id,
        orderId: updatedPayment.orderId,
        paymentId: updatedPayment.paymentId,
        amount: updatedPayment.amount,
        currency: updatedPayment.currency,
        status: updatedPayment.status,
        planId: updatedPayment.planId,
        planName: updatedPayment.planName,
        billingCycle: updatedPayment.billingCycle,
        createdAt: updatedPayment.createdAt.toISOString(),
        updatedAt: updatedPayment.updatedAt.toISOString(),
      },
      subscription: {
        status: updatedUser.subscriptionStatus,
        plan: updatedUser.storagePlan,
        expiresAt: updatedUser.subscriptionEndDate ? updatedUser.subscriptionEndDate.toISOString() : null,
        storageQuotaBytes: Number(updatedUser.storageQuotaBytes),
        hasCloudAccess: true,
      },
    };
  }

  /**
   * 3. Retrieves payment history for the authenticated user only.
   */
  public static async getPaymentHistory(userId: string) {
    const payments = await prisma.payment.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return payments.map((p) => ({
      id: p.id,
      orderId: p.orderId,
      paymentId: p.paymentId,
      amount: p.amount,
      amountRupees: Math.round(p.amount / 100),
      currency: p.currency,
      status: p.status,
      planId: p.planId,
      planName: p.planName,
      billingCycle: p.billingCycle,
      paymentMethod: p.paymentMethod,
      receipt: p.receipt,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }));
  }

  /**
   * 4. Retrieves single payment by ID for the authenticated owner only.
   */
  public static async getPaymentById(userId: string, id: string) {
    const payment = await prisma.payment.findFirst({
      where: {
        id,
        userId,
      },
    });

    if (!payment) {
      throw new AppError(404, "NotFound", "Payment record not found");
    }

    return {
      id: payment.id,
      orderId: payment.orderId,
      paymentId: payment.paymentId,
      amount: payment.amount,
      amountRupees: Math.round(payment.amount / 100),
      currency: payment.currency,
      status: payment.status,
      planId: payment.planId,
      planName: payment.planName,
      billingCycle: payment.billingCycle,
      paymentMethod: payment.paymentMethod,
      receipt: payment.receipt,
      errorMessage: payment.errorMessage,
      createdAt: payment.createdAt.toISOString(),
      updatedAt: payment.updatedAt.toISOString(),
    };
  }

  /**
   * 5. Handles incoming Razorpay webhooks idempotently using raw body verification.
   */
  public static async handleWebhook(
    rawBody: Buffer | string,
    signature: string
  ): Promise<{ status: string; event?: string; duplicate?: boolean }> {
    const secret = razorpayConfig.webhookSecret;

    if (!secret) {
      const allowTestBypass =
        process.env.NODE_ENV === "test" &&
        process.env.ALLOW_TEST_PAYMENT_BYPASS === "true";

      if (!allowTestBypass) {
        throw new AppError(500, "ConfigurationError", "Webhook secret not configured on server");
      }
    } else {
      if (!signature || typeof signature !== "string" || !signature.trim()) {
        throw new AppError(400, "BadRequest", "Missing Razorpay webhook signature");
      }

      const bodyBuffer = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
      const expectedSignature = crypto
        .createHmac("sha256", secret)
        .update(bodyBuffer)
        .digest("hex");

      const expectedBuffer = Buffer.from(expectedSignature, "utf8");
      const actualBuffer = Buffer.from(signature.trim(), "utf8");

      let isValid = false;
      if (expectedBuffer.length === actualBuffer.length) {
        isValid = crypto.timingSafeEqual(expectedBuffer, actualBuffer);
      }

      if (!isValid) {
        throw new AppError(400, "BadRequest", "Invalid Razorpay webhook signature");
      }
    }

    const payload = typeof rawBody === "string" ? JSON.parse(rawBody) : JSON.parse(rawBody.toString("utf8"));
    const eventName = payload.event;
    const eventPayload = payload.payload;

    if (eventName === "payment.captured" || eventName === "order.paid") {
      const paymentEntity = eventPayload?.payment?.entity;
      const orderId = paymentEntity?.order_id || eventPayload?.order?.entity?.id;
      const paymentId = paymentEntity?.id;

      if (orderId) {
        const existingPayment = await prisma.payment.findUnique({
          where: { orderId },
        });

        if (existingPayment) {
          if (existingPayment.status === "CAPTURED") {
            return { status: "ok", event: eventName, duplicate: true };
          }

          const plan = existingPayment.planId ? SUBSCRIPTION_PLANS[existingPayment.planId] : null;
          const now = new Date();
          const expiryDate = plan
            ? new Date(now.getTime() + plan.durationDays * 24 * 60 * 60 * 1000)
            : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

          await prisma.$transaction([
            prisma.payment.update({
              where: { orderId },
              data: {
                status: "CAPTURED",
                paymentId: paymentId || existingPayment.paymentId,
                paymentMethod: paymentEntity?.method || "RAZORPAY",
                updatedAt: now,
              },
            }),
            prisma.user.update({
              where: { id: existingPayment.userId || "" },
              data: {
                storagePlan: plan?.id || existingPayment.planId || "PRO_MONTHLY",
                subscriptionStatus: "ACTIVE",
                storageQuotaBytes: BigInt(plan?.storageQuotaBytes || 5368709120),
                subscriptionStartDate: now,
                subscriptionEndDate: expiryDate,
                subscriptionExpiresAt: expiryDate,
                paymentProvider: "RAZORPAY",
                paymentReference: paymentId || existingPayment.paymentId,
              },
            }),
          ]);
        }
      }
    } else if (eventName === "payment.failed") {
      const paymentEntity = eventPayload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id;
      const errorDesc = paymentEntity?.error_description || "Payment failed at gateway";

      if (orderId) {
        await prisma.payment.updateMany({
          where: { orderId, status: "PENDING" },
          data: {
            status: "FAILED",
            paymentId,
            errorMessage: errorDesc,
            updatedAt: new Date(),
          },
        });
      }
    }

    return { status: "ok", event: eventName };
  }
}
