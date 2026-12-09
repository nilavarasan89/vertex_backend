import { Request, Response, NextFunction } from "express";
import { SubscriptionService } from "../services/subscription.service";
import { AppError } from "../errors/app-error";

export class SubscriptionController {
  public static async getSubscription(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      const subscription = await SubscriptionService.getUserSubscription(userId);
      res.status(200).json({
        success: true,
        data: subscription,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getPlans(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const plans = SubscriptionService.getPlans();
      res.status(200).json({
        success: true,
        data: plans,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async checkout(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      const { planId, paymentProvider } = req.body;
      if (!planId) {
        throw new AppError(400, "BadRequest", "planId is required");
      }

      const checkoutData = await SubscriptionService.createCheckout(
        userId,
        planId,
        paymentProvider || "RAZORPAY"
      );

      res.status(201).json({
        success: true,
        data: checkoutData,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async verify(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      const { orderId, paymentId, signature, sandboxVerification } = req.body;
      if (!orderId || !paymentId) {
        throw new AppError(400, "BadRequest", "orderId and paymentId are required");
      }

      const updatedSubscription = await SubscriptionService.verifyPayment(userId, {
        orderId,
        paymentId,
        signature: signature || "",
        sandboxVerification: Boolean(sandboxVerification),
      });

      res.status(200).json({
        success: true,
        message: "Payment verified successfully and subscription activated",
        data: updatedSubscription,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async cancel(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      const { reason } = req.body;
      const cancelledSubscription = await SubscriptionService.cancelSubscription(
        userId,
        reason
      );

      res.status(200).json({
        success: true,
        message: "Subscription renewal cancelled. Cloud storage remains active until the end of your billing cycle.",
        data: cancelledSubscription,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getHistory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      const history = await SubscriptionService.getHistory(userId);
      res.status(200).json({
        success: true,
        data: history,
      });
    } catch (err) {
      next(err);
    }
  }
}
