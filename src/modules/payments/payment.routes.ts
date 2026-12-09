import { Router } from "express";
import { PaymentController } from "./payment.controller";
import { authenticateToken } from "../../middlewares/auth.middleware";

export const paymentRouter = Router();

// Webhook endpoint: Public but strictly HMAC signature-verified
paymentRouter.post("/webhook", PaymentController.webhook);

// Protected routes (User authentication mandatory)
paymentRouter.post("/create-order", authenticateToken, PaymentController.createOrder);
paymentRouter.post("/verify", authenticateToken, PaymentController.verify);
paymentRouter.get("/history", authenticateToken, PaymentController.getHistory);
paymentRouter.get("/:id", authenticateToken, PaymentController.getPaymentById);
