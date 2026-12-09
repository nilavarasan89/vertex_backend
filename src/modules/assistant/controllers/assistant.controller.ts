import { Request, Response, NextFunction } from "express";
import { AssistantService } from "../services/assistant.service";

export class AssistantController {
  /**
   * POST /api/assistant/chat
   * Processes a natural language feature request and returns smart recommendations.
   */
  public static async chat(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user!.id;
      const recommendation = await AssistantService.processChat(userId, req.body);
      res.status(200).json({
        success: true,
        data: recommendation,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/assistant/usage
   * Retrieves active plan entitlements, daily message/voice consumption, and remaining quotas.
   */
  public static async getUsage(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user!.id;
      const usage = await AssistantService.getUsage(userId);
      res.status(200).json({
        success: true,
        data: usage,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/assistant/features
   * Lists verified registered tools and capabilities.
   */
  public static async listFeatures(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const { query, category, status } = req.query as {
        query?: string;
        category?: string;
        status?: string;
      };
      const features = AssistantService.getFeatures({ query, category, status });
      res.status(200).json({
        success: true,
        count: features.length,
        data: features,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/assistant/conversations
   * Lists assistant conversation history for the current user.
   */
  public static async listConversations(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user!.id;
      const conversations = await AssistantService.listConversations(userId);
      res.status(200).json({
        success: true,
        data: conversations,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/assistant/conversations/:id
   * Retrieves conversation by ID with message history.
   */
  public static async getConversation(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user!.id;
      const conversationId = req.params.id as string;
      const conversation = await AssistantService.getConversationById(
        userId,
        conversationId
      );
      res.status(200).json({
        success: true,
        data: conversation,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/assistant/conversations/:id
   * Deletes a conversation by ID.
   */
  public static async deleteConversation(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user!.id;
      const conversationId = req.params.id as string;
      const result = await AssistantService.deleteConversation(
        userId,
        conversationId
      );
      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/assistant/feedback
   * Submits user rating and feedback on a recommendation.
   */
  public static async recordFeedback(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user!.id;
      const feedback = await AssistantService.recordFeedback(userId, req.body);
      res.status(201).json({
        success: true,
        data: feedback,
      });
    } catch (error) {
      next(error);
    }
  }
}
