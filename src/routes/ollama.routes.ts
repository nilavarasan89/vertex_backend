import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { authenticateToken } from "../middlewares/auth.middleware";
import {
  verifyUserCloudAiConsent,
  CLOUD_AI_CONSENT_REQUIRED_CODE,
  CLOUD_AI_CONSENT_REQUIRED_MESSAGE,
} from "../middlewares/cloud-ai-consent.middleware";
import { OllamaService, OllamaChatOptions } from "../services/ollama.service";
import { OllamaQuotaService } from "../services/ollama-quota.service";
import { AiToolAllowlistService } from "../services/ai-tool-allowlist.service";
import { AppError } from "../errors/app-error";
import { env } from "../config/environment";

export const ollamaRouter = Router();

// Strict authentication required for all Ollama endpoints
ollamaRouter.use(authenticateToken);

// ==============================================================================
// VALIDATION SCHEMAS
// ==============================================================================

const chatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().min(1, "Message content cannot be empty"),
});

const chatRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1, "At least one message is required"),
  model: z.string().optional().nullable(),
  endpointUrl: z.string().url().optional().nullable(),
  timeoutMs: z.number().int().positive().optional().nullable(),
  requireCloud: z.boolean().optional().nullable(),
  options: z
    .object({
      temperature: z.number().min(0).max(2).optional().nullable(),
      topP: z.number().min(0).max(1).optional().nullable(),
      maxTokens: z.number().int().positive().optional().nullable(),
      contextWindow: z.number().int().positive().optional().nullable(),
    })
    .optional()
    .nullable(),
  toolSelection: z
    .object({
      toolId: z.string(),
      params: z.record(z.string(), z.any()).optional().nullable(),
    })
    .optional()
    .nullable(),
});

const toolValidateSchema = z.object({
  toolId: z.string().min(1, "toolId is required"),
  params: z.record(z.string(), z.any()).optional(),
});

// ==============================================================================
// 1. GET /api/ollama/status
// ==============================================================================
ollamaRouter.get("/status", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const customEndpoint = typeof req.query.endpointUrl === "string" ? req.query.endpointUrl : undefined;
    const customModel = typeof req.query.model === "string" ? req.query.model : undefined;
    const trustedBaseUrl = OllamaService.resolveTrustedBaseUrl(customEndpoint);

    if (!OllamaService.isTunnelAccessAllowedForUser(req.user?.email, trustedBaseUrl)) {
      return res.status(403).json({
        error: "Forbidden",
        code: "OLLAMA_TUNNEL_FORBIDDEN",
        message: "Remote Ollama tunnel access is restricted to authorized development test users.",
      });
    }

    const health = await OllamaService.getStatus(trustedBaseUrl, customModel);
    const quota = req.user ? await OllamaQuotaService.getQuotaStatus(req.user.id) : null;

    res.json({
      status: health.status,
      isOnline: health.isOnline,
      modelAvailable: health.modelAvailable,
      configuredModel: health.configuredModel,
      availableModels: health.availableModels,
      processingLocation: health.processingLocation,
      latencyMs: health.latencyMs,
      error: health.error,
      quota,
    });
  } catch (error) {
    next(error);
  }
});

// ==============================================================================
// 2. POST /api/ollama/chat
// ==============================================================================
ollamaRouter.post("/chat", async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?.id;
  if (!userId) {
    return next(new AppError(401, "UNAUTHORIZED", "User is not authenticated."));
  }

  // 1. Validate request body
  const parseResult = chatRequestSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({
      error: "BAD_REQUEST",
      message: "Invalid chat request body",
      details: parseResult.error.issues,
    });
  }

  const { messages, model, endpointUrl, timeoutMs, requireCloud, options, toolSelection } = parseResult.data;
  const targetModel = model || env.OLLAMA_MODEL || "qwen3:1.7b";
  let baseUrl: string;
  try {
    baseUrl = OllamaService.resolveTrustedBaseUrl(endpointUrl ?? undefined);
  } catch (urlErr) {
    return next(urlErr);
  }
  const processingLocation = OllamaService.getProcessingLocation(baseUrl);

  if (!OllamaService.isTunnelAccessAllowedForUser(req.user?.email, baseUrl)) {
    return res.status(403).json({
      error: "Forbidden",
      code: "OLLAMA_TUNNEL_FORBIDDEN",
      message: "Remote Ollama tunnel access is restricted to authorized development test users.",
    });
  }

  const sanitizedOptions: OllamaChatOptions | undefined = options
    ? {
        temperature: options.temperature ?? undefined,
        topP: options.topP ?? undefined,
        maxTokens: options.maxTokens ?? undefined,
        contextWindow: options.contextWindow ?? undefined,
      }
    : undefined;

  // 2. Validate Cloud AI consent according to actual processing location
  // If remote cloud egress is detected OR client explicitly targets cloud processing, verify consent
  const isCloudEgress = processingLocation === "remote" || requireCloud === true;
  if (isCloudEgress) {
    const hasConsent = await verifyUserCloudAiConsent(userId);
    if (!hasConsent) {
      return res.status(403).json({
        error: "Forbidden",
        code: CLOUD_AI_CONSENT_REQUIRED_CODE,
        message: CLOUD_AI_CONSENT_REQUIRED_MESSAGE,
      });
    }
  }

  // 3. Optional tool validation before running AI
  let validatedTool: any = null;
  if (toolSelection) {
    try {
      validatedTool = AiToolAllowlistService.validateToolSelection(
        toolSelection.toolId,
        toolSelection.params || {}
      );
    } catch (toolErr) {
      return next(toolErr);
    }
  }

  // 4. Atomic quota reservation in PostgreSQL
  let ticket: any;
  try {
    ticket = await OllamaQuotaService.reserveQuotaSlot(userId, targetModel, processingLocation);
  } catch (quotaErr) {
    return next(quotaErr);
  }

  // 5. Execute inference against Ollama
  try {
    const result = await OllamaService.chat({
      messages,
      model: targetModel,
      baseUrl,
      timeoutMs: timeoutMs ?? undefined,
      options: sanitizedOptions,
    });

    // 6. Commit quota upon success
    await OllamaQuotaService.commitQuota(ticket, {
      tokensUsed: result.tokensUsed,
      promptTokens: result.promptTokens,
      durationMs: result.totalDurationMs,
    });

    const userQuota = await OllamaQuotaService.getQuotaStatus(userId);

    console.log(
      `[Ollama-DIAG] Chat response generated: model=${result.model}, duration=${result.totalDurationMs}ms, tokens=${result.tokensUsed}, quotaRemaining=${userQuota.remainingToday}`
    );

    res.json({
      message: {
        role: result.role,
        content: result.text,
        thinking: result.thinking,
      },
      model: result.model,
      processingLocation: result.processingLocation,
      tokensUsed: result.tokensUsed,
      promptTokens: result.promptTokens,
      durationMs: result.totalDurationMs,
      toolCall: validatedTool,
      quotaRemaining: userQuota.remainingToday,
      quota: userQuota,
    });
  } catch (inferenceErr: any) {
    // 7. Rollback quota on failure (do not penalize user for server/Ollama errors)
    await OllamaQuotaService.rollbackQuota(ticket, inferenceErr);
    console.error(`[Ollama-DIAG] Chat inference error: ${inferenceErr?.message || inferenceErr}`);
    if (!res.headersSent) {
      next(inferenceErr);
    }
  }
});

// ==============================================================================
// 3. POST /api/ollama/chat/stream
// ==============================================================================
ollamaRouter.post("/chat/stream", async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?.id;
  if (!userId) {
    return next(new AppError(401, "UNAUTHORIZED", "User is not authenticated."));
  }

  // 1. Validate request body
  const parseResult = chatRequestSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({
      error: "BAD_REQUEST",
      message: "Invalid chat request body",
      details: parseResult.error.issues,
    });
  }

  const { messages, model, endpointUrl, timeoutMs, requireCloud, options } = parseResult.data;
  const targetModel = model || env.OLLAMA_MODEL || "qwen3:1.7b";
  let baseUrl: string;
  try {
    baseUrl = OllamaService.resolveTrustedBaseUrl(endpointUrl ?? undefined);
  } catch (urlErr) {
    return next(urlErr);
  }
  const processingLocation = OllamaService.getProcessingLocation(baseUrl);

  if (!OllamaService.isTunnelAccessAllowedForUser(req.user?.email, baseUrl)) {
    return res.status(403).json({
      error: "Forbidden",
      code: "OLLAMA_TUNNEL_FORBIDDEN",
      message: "Remote Ollama tunnel access is restricted to authorized development test users.",
    });
  }

  const sanitizedOptions: OllamaChatOptions | undefined = options
    ? {
        temperature: options.temperature ?? undefined,
        topP: options.topP ?? undefined,
        maxTokens: options.maxTokens ?? undefined,
        contextWindow: options.contextWindow ?? undefined,
      }
    : undefined;

  // 2. Validate Cloud AI consent according to actual processing location
  const isCloudEgress = processingLocation === "remote" || requireCloud === true;
  if (isCloudEgress) {
    const hasConsent = await verifyUserCloudAiConsent(userId);
    if (!hasConsent) {
      return res.status(403).json({
        error: "Forbidden",
        code: CLOUD_AI_CONSENT_REQUIRED_CODE,
        message: CLOUD_AI_CONSENT_REQUIRED_MESSAGE,
      });
    }
  }

  // 3. Atomic quota reservation
  let ticket: any;
  try {
    ticket = await OllamaQuotaService.reserveQuotaSlot(userId, targetModel, processingLocation);
  } catch (quotaErr) {
    return next(quotaErr);
  }

  // 4. Initialize SSE response
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  let totalTokens = 0;
  let hasStreamedAny = false;

  try {
    const stream = OllamaService.chatStream({
      messages,
      model: targetModel,
      baseUrl,
      timeoutMs: timeoutMs ?? undefined,
      options: sanitizedOptions,
    });

    for await (const chunk of stream) {
      hasStreamedAny = true;
      if (chunk.tokensUsed) {
        totalTokens = chunk.tokensUsed;
      }
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      if (chunk.done) {
        break;
      }
    }

    // 5. Commit quota upon completion
    await OllamaQuotaService.commitQuota(ticket, {
      tokensUsed: totalTokens,
      streamed: true,
    });

    console.log(
      `[Ollama-DIAG] Chat stream finished: model=${targetModel}, tokensUsed=${totalTokens}`
    );

    res.write(`data: ${JSON.stringify({ done: true, final: true })}\n\n`);
    res.end();
  } catch (streamErr: any) {
    // 6. Rollback quota if stream aborted or failed
    await OllamaQuotaService.rollbackQuota(ticket, streamErr);
    console.error(`[Ollama-DIAG] Chat stream error: ${streamErr?.message || streamErr}`);

    if (!hasStreamedAny && !res.headersSent) {
      return next(streamErr);
    } else {
      res.write(
        `data: ${JSON.stringify({
          error: streamErr?.message || "Stream terminated unexpectedly",
          done: true,
        })}\n\n`
      );
      res.end();
    }
  }
});

// ==============================================================================
// 4. POST /api/ollama/tools/validate
// ==============================================================================
ollamaRouter.post("/tools/validate", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parseResult = toolValidateSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: "BAD_REQUEST",
        message: "Invalid tool validation payload",
        details: parseResult.error.issues,
      });
    }

    const { toolId, params } = parseResult.data;
    const validated = AiToolAllowlistService.validateToolSelection(toolId, params);

    res.json({
      success: true,
      tool: validated,
    });
  } catch (error) {
    next(error);
  }
});

// ==============================================================================
// 5. GET /api/ollama/tools/catalog
// ==============================================================================
ollamaRouter.get("/tools/catalog", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const report = AiToolAllowlistService.getToolStatusReport();
    res.json(report);
  } catch (error) {
    next(error);
  }
});
