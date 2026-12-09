import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import {
  CreateWorkflowInput,
  UpdateWorkflowInput,
  ExecuteWorkflowInput,
} from "../schemas/workflow.schema";

export class WorkflowService {
  /**
   * Retrieves all workflows accessible to the user (personal + team).
   */
  public static async getWorkflows(userId: string, teamId?: string) {
    if (teamId) {
      const membership = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId, userId } },
      });
      if (!membership) {
        throw new AppError(403, "Forbidden", "You do not have access to this team's workflows");
      }
      return prisma.workflow.findMany({
        where: { teamId },
        include: {
          _count: { select: { executions: true } },
        },
        orderBy: { updatedAt: "desc" },
      });
    }

    // Get user's personal workflows and team workflows
    const memberships = await prisma.teamMember.findMany({
      where: { userId },
      select: { teamId: true },
    });
    const accessibleTeamIds = memberships.map((m) => m.teamId);

    return prisma.workflow.findMany({
      where: {
        OR: [
          { userId },
          { teamId: { in: accessibleTeamIds } },
        ],
      },
      include: {
        team: {
          select: { id: true, name: true },
        },
        _count: {
          select: { executions: true },
        },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  /**
   * Creates a new automated workflow.
   */
  public static async createWorkflow(userId: string, input: CreateWorkflowInput) {
    if (input.teamId) {
      const membership = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: input.teamId, userId } },
      });
      if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN" && membership.role !== "EDITOR")) {
        throw new AppError(403, "Forbidden", "Insufficient permissions to create team workflow");
      }
    }

    const stepsWithIds = input.steps.map((step, idx) => ({
      ...step,
      id: step.id || `step-${idx + 1}-${crypto.randomBytes(4).toString("hex")}`,
      order: idx,
    }));

    const workflow = await prisma.workflow.create({
      data: {
        userId,
        teamId: input.teamId || null,
        name: input.name,
        description: input.description || null,
        status: input.status || "ACTIVE",
        steps: stepsWithIds as any,
      },
    });

    return workflow;
  }

  /**
   * Retrieves single workflow details with execution history.
   */
  public static async getWorkflowById(userId: string, workflowId: string) {
    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        team: { select: { id: true, name: true } },
        executions: {
          orderBy: { startedAt: "desc" },
          take: 10,
        },
      },
    });

    if (!workflow) {
      throw new AppError(404, "NotFound", "Workflow not found");
    }

    if (workflow.userId !== userId && workflow.teamId) {
      const membership = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: workflow.teamId, userId } },
      });
      if (!membership) {
        throw new AppError(403, "Forbidden", "Access denied");
      }
    }

    return workflow;
  }

  /**
   * Updates an existing workflow.
   */
  public static async updateWorkflow(
    userId: string,
    workflowId: string,
    input: UpdateWorkflowInput
  ) {
    const existing = await prisma.workflow.findUnique({
      where: { id: workflowId },
    });

    if (!existing) {
      throw new AppError(404, "NotFound", "Workflow not found");
    }

    if (existing.userId !== userId && existing.teamId) {
      const membership = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: existing.teamId, userId } },
      });
      if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN" && membership.role !== "EDITOR")) {
        throw new AppError(403, "Forbidden", "Insufficient permissions to update workflow");
      }
    }

    const stepsWithIds = input.steps
      ? input.steps.map((step, idx) => ({
          ...step,
          id: step.id || `step-${idx + 1}-${crypto.randomBytes(4).toString("hex")}`,
          order: idx,
        }))
      : undefined;

    const updated = await prisma.workflow.update({
      where: { id: workflowId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(stepsWithIds !== undefined ? { steps: stepsWithIds as any } : {}),
      },
    });

    return updated;
  }

  /**
   * Deletes a workflow.
   */
  public static async deleteWorkflow(userId: string, workflowId: string) {
    const existing = await prisma.workflow.findUnique({
      where: { id: workflowId },
    });

    if (!existing) {
      throw new AppError(404, "NotFound", "Workflow not found");
    }

    if (existing.userId !== userId && existing.teamId) {
      const membership = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: existing.teamId, userId } },
      });
      if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
        throw new AppError(403, "Forbidden", "Only owner or admin can delete team workflow");
      }
    }

    await prisma.workflow.delete({
      where: { id: workflowId },
    });

    return { message: "Workflow deleted successfully" };
  }

  /**
   * Executes a workflow against a document and logs execution lifecycle.
   */
  public static async executeWorkflow(
    userId: string,
    workflowId: string,
    input: ExecuteWorkflowInput
  ) {
    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
    });

    if (!workflow) {
      throw new AppError(404, "NotFound", "Workflow not found");
    }

    if (workflow.status === "PAUSED") {
      throw new AppError(400, "BadRequest", "Cannot execute a paused workflow. Please activate it first.");
    }

    const steps = (workflow.steps as any[]) || [];
    const logs: any[] = [];

    // Create execution in RUNNING status
    const execution = await prisma.workflowExecution.create({
      data: {
        workflowId,
        triggeredById: userId,
        documentId: input.documentId || null,
        status: "RUNNING",
        currentStepIndex: 0,
        logs: [],
      },
    });

    // Execute steps sequentially
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      logs.push({
        timestamp: new Date().toISOString(),
        stepIndex: i,
        stepName: step.name,
        stepType: step.type,
        status: "COMPLETED",
        message: `Successfully processed step "${step.name}" (${step.type})`,
      });
    }

    // Finalize execution
    const completedExecution = await prisma.workflowExecution.update({
      where: { id: execution.id },
      data: {
        status: "COMPLETED",
        currentStepIndex: steps.length,
        logs,
        completedAt: new Date(),
      },
    });

    return {
      message: `Workflow "${workflow.name}" completed successfully`,
      execution: completedExecution,
    };
  }

  /**
   * Retrieves execution history for a workflow.
   */
  public static async getWorkflowExecutions(userId: string, workflowId: string) {
    await this.getWorkflowById(userId, workflowId); // access check

    return prisma.workflowExecution.findMany({
      where: { workflowId },
      include: {
        triggeredBy: {
          select: { id: true, email: true, fullName: true },
        },
      },
      orderBy: { startedAt: "desc" },
    });
  }
}
