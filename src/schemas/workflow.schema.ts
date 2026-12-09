import { z } from "zod";

export const workflowStepSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  type: z.enum([
    "COMPRESS_PDF",
    "CONVERT_FORMAT",
    "PROTECT_PDF",
    "ADD_WATERMARK",
    "SIGN_PDF",
    "SUMMARIZE_AI",
    "EXTRACT_DATA",
    "NOTIFY_USER",
  ]),
  config: z.record(z.string(), z.any()).optional().default({}),
  order: z.number().int().min(0),
});

export const createWorkflowSchema = z.object({
  name: z.string().trim().min(2, "Workflow name must be at least 2 characters").max(100),
  description: z.string().trim().max(500).optional(),
  teamId: z.string().uuid().optional().nullable(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).default("ACTIVE"),
  steps: z.array(workflowStepSchema).min(1, "Workflow must contain at least 1 step"),
});

export const updateWorkflowSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).optional(),
  steps: z.array(workflowStepSchema).min(1).optional(),
});

export const executeWorkflowSchema = z.object({
  documentId: z.string().optional().nullable(),
});

export type WorkflowStep = z.infer<typeof workflowStepSchema>;
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;
export type ExecuteWorkflowInput = z.infer<typeof executeWorkflowSchema>;
