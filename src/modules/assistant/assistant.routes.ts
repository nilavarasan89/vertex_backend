import { Router } from "express";
import { authenticateToken } from "../../middlewares/auth.middleware";
import {
  validateBody,
  validateParams,
} from "../../middlewares/validate.middleware";
import {
  chatRequestSchema,
  conversationIdParamSchema,
  feedbackRequestSchema,
} from "./schemas/assistant.schema";
import { AssistantController } from "./controllers/assistant.controller";

export const assistantRouter = Router();

// All assistant recommendation endpoints require user authentication
assistantRouter.use(authenticateToken);

// 1. Natural Language Feature Recommendation Chat
assistantRouter.post(
  "/chat",
  validateBody(chatRequestSchema),
  AssistantController.chat
);

// 2. Verified Feature Catalog
assistantRouter.get("/features", AssistantController.listFeatures);

// 3. Centralized AI Agent Quotas & Usage Status
assistantRouter.get("/usage", AssistantController.getUsage);

// 4. Conversation Management & History
assistantRouter.get("/conversations", AssistantController.listConversations);

assistantRouter.get(
  "/conversations/:id",
  validateParams(conversationIdParamSchema),
  AssistantController.getConversation
);

assistantRouter.delete(
  "/conversations/:id",
  validateParams(conversationIdParamSchema),
  AssistantController.deleteConversation
);

// 4. Recommendation Quality Feedback
assistantRouter.post(
  "/feedback",
  validateBody(feedbackRequestSchema),
  AssistantController.recordFeedback
);
