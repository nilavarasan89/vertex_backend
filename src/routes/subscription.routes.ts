import { Router } from "express";
import { authenticateToken } from "../middlewares/auth.middleware";
import { SubscriptionController } from "../controllers/subscription.controller";

export const subscriptionRouter = Router();

// GET /api/subscription/plans - Public or authenticated plan discovery
subscriptionRouter.get("/plans", SubscriptionController.getPlans);

// Protected subscription endpoints
subscriptionRouter.use(authenticateToken);

// GET /api/subscription - Current user's subscription & cloud quota status
subscriptionRouter.get("/", SubscriptionController.getSubscription);

// POST /api/subscription/checkout - Initiate plan checkout
subscriptionRouter.post("/checkout", SubscriptionController.checkout);

// POST /api/subscription/verify - Verify payment & activate subscription
subscriptionRouter.post("/verify", SubscriptionController.verify);

// POST /api/subscription/cancel - Cancel auto-renewal
subscriptionRouter.post("/cancel", SubscriptionController.cancel);

// GET /api/subscription/history - Transaction history
subscriptionRouter.get("/history", SubscriptionController.getHistory);
