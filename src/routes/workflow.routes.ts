import { Router } from "express";
import { WorkflowController } from "../controllers/workflow.controller";
import { authenticateToken } from "../middlewares/auth.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import {
  createWorkflowSchema,
  updateWorkflowSchema,
  executeWorkflowSchema,
} from "../schemas/workflow.schema";

export const workflowRouter = Router();

workflowRouter.use(authenticateToken);

workflowRouter.get("/", WorkflowController.getWorkflows);
workflowRouter.post("/", validateBody(createWorkflowSchema), WorkflowController.createWorkflow);
workflowRouter.get("/:workflowId", WorkflowController.getWorkflowById);
workflowRouter.patch("/:workflowId", validateBody(updateWorkflowSchema), WorkflowController.updateWorkflow);
workflowRouter.delete("/:workflowId", WorkflowController.deleteWorkflow);
workflowRouter.post(
  "/:workflowId/execute",
  validateBody(executeWorkflowSchema),
  WorkflowController.executeWorkflow
);
workflowRouter.get("/:workflowId/executions", WorkflowController.getWorkflowExecutions);
