import { Request, Response, NextFunction } from "express";
import { AiService } from "../services/ai.service";

export class AiController {
  public static async createConversation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.createConversation(req.user!.id, req.body);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async listConversations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.listConversations(req.user!.id);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getConversation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.getConversation(req.user!.id, req.params.id as string);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async deleteConversation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.deleteConversation(req.user!.id, req.params.id as string);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }

  public static async sendMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.postMessage(req.user!.id, req.params.id as string, req.body);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getJobStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.getJobStatus(req.user!.id, req.params.id as string);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }

  public static async ingestDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AiService.ingestDocument(req.user!.id, req.params.id as string);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
}
