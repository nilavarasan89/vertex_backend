import { Request, Response, NextFunction } from "express";
import { WorkflowService } from "../services/workflow.service";

export class WorkflowController {
  public static async getWorkflows(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = req.query.teamId as string | undefined;
      const workflows = await WorkflowService.getWorkflows(userId, teamId);
      res.status(200).json({ success: true, data: workflows });
    } catch (err) {
      next(err);
    }
  }

  public static async createWorkflow(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const workflow = await WorkflowService.createWorkflow(userId, req.body);
      res.status(201).json({ success: true, message: "Workflow created successfully", data: workflow });
    } catch (err) {
      next(err);
    }
  }

  public static async getWorkflowById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const workflowId = Array.isArray(req.params.workflowId) ? req.params.workflowId[0] : req.params.workflowId;
      const workflow = await WorkflowService.getWorkflowById(userId, workflowId);
      res.status(200).json({ success: true, data: workflow });
    } catch (err) {
      next(err);
    }
  }

  public static async updateWorkflow(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const workflowId = Array.isArray(req.params.workflowId) ? req.params.workflowId[0] : req.params.workflowId;
      const updated = await WorkflowService.updateWorkflow(userId, workflowId, req.body);
      res.status(200).json({ success: true, message: "Workflow updated successfully", data: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async deleteWorkflow(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const workflowId = Array.isArray(req.params.workflowId) ? req.params.workflowId[0] : req.params.workflowId;
      const result = await WorkflowService.deleteWorkflow(userId, workflowId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async executeWorkflow(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const workflowId = Array.isArray(req.params.workflowId) ? req.params.workflowId[0] : req.params.workflowId;
      const result = await WorkflowService.executeWorkflow(userId, workflowId, req.body);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async getWorkflowExecutions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const workflowId = Array.isArray(req.params.workflowId) ? req.params.workflowId[0] : req.params.workflowId;
      const executions = await WorkflowService.getWorkflowExecutions(userId, workflowId);
      res.status(200).json({ success: true, data: executions });
    } catch (err) {
      next(err);
    }
  }
}
