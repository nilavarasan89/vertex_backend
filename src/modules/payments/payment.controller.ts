import { Request, Response, NextFunction } from "express";
import { PaymentService } from "./payment.service";
import {
  createOrderSchema,
  verifyPaymentSchema,
  getPaymentByIdSchema,
} from "./payment.validation";
import { AppError } from "../../errors/app-error";

export class PaymentController {
  /**
   * POST /api/payments/create-order
   */
  public static async createOrder(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      let bodyData = req.body;
      if (typeof bodyData === "string") {
        try {
          bodyData = JSON.parse(bodyData);
        } catch (_) {}
      }

      const validated = createOrderSchema.parse(bodyData);

      const orderData = await PaymentService.createOrder(
        userId,
        validated.planId,
        validated.notes
      );

      res.status(201).json({
        success: true,
        message: "Payment order created successfully",
        data: orderData,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/payments/verify
   */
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

      let bodyData = req.body;
      if (typeof bodyData === "string") {
        try {
          bodyData = JSON.parse(bodyData);
        } catch (_) {}
      }

      const validated = verifyPaymentSchema.parse(bodyData);

      const result = await PaymentService.verifyPayment(userId, {
        orderId: validated.orderId,
        paymentId: validated.paymentId,
        signature: validated.signature,
      });

      res.status(200).json({
        success: true,
        message: result.message,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/payments/history
   */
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

      const history = await PaymentService.getPaymentHistory(userId);

      res.status(200).json({
        success: true,
        data: history,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/payments/:id
   */
  public static async getPaymentById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError(401, "Unauthorized", "User authentication required");
      }

      const { id } = getPaymentByIdSchema.parse(req.params);

      const payment = await PaymentService.getPaymentById(userId, id);

      res.status(200).json({
        success: true,
        data: payment,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/payments/webhook
   */
  public static async webhook(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const signature = (req.headers["x-razorpay-signature"] as string) || "";
      const rawBody = (req as any).rawBody || JSON.stringify(req.body);

      const result = await PaymentService.handleWebhook(rawBody, signature);

      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }
}
