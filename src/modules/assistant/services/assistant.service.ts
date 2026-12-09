import { prisma } from "../../../lib/prisma";
import { env } from "../../../config/environment";
import { AppError } from "../../../errors/app-error";
import { AiChatMessage, AiProviderManager } from "../../../lib/ai-provider";
import { FeatureRegistry } from "../feature-registry";
import { IntentMatcherService } from "./intent-matcher.service";
import { AssistantUsageService } from "./assistant-usage.service";
import {
  AssistantChatRequest,
  AssistantFeedbackRequest,
  FeatureDefinition,
  RecommendationResult,
} from "../types/assistant.types";

export class AssistantService {
  private static readonly HISTORY_MESSAGE_LIMIT = 12;

  /**
   * Processes a chat query, determines user intent, saves conversation & message
   * to the database, and returns feature recommendations or AI responses.
   */
  public static async processChat(
    userId: string,
    request: AssistantChatRequest
  ): Promise<RecommendationResult> {
    const messageText = request.message?.trim();
    if (!messageText) {
      throw new AppError(400, "BadRequest", "Message cannot be empty");
    }

    // 0. Centralized Quota Enforcement & Safety Validation
    await AssistantUsageService.validateQuotaBeforeExecution(userId, {
      voiceDurationSeconds: request.voiceDurationSeconds,
    });

    if (
      request.documentContext?.sizeBytes &&
      request.documentContext.sizeBytes > 25 * 1024 * 1024
    ) {
      throw new AppError(
        400,
        "BadRequest",
        "Document exceeds safety limit of 25MB for AI analysis"
      );
    }

    // 1. Resolve or Create Conversation
    let conversation: { id: string; userId: string; title: string };
    let priorHistory: AiChatMessage[] = [];

    if (request.conversationId) {
      const existing = await prisma.assistantConversation.findFirst({
        where: {
          id: request.conversationId,
          userId,
        },
      });

      if (!existing) {
        throw new AppError(404, "NotFound", "Conversation not found");
      }
      conversation = existing;
      priorHistory = await this.loadConversationHistory(conversation.id);
    } else {
      // Create new conversation with auto-generated title
      const title =
        messageText.length > 40
          ? `${messageText.substring(0, 37)}...`
          : messageText;

      conversation = await prisma.assistantConversation.create({
        data: {
          userId,
          title,
        },
      });
    }

    // 2. Persist User Message
    await prisma.assistantMessage.create({
      data: {
        conversationId: conversation.id,
        sender: "USER",
        content: messageText,
      },
    });

    // 3. Dual-Engine Intent Matching: Heuristic Primary + LLM Enhancement / General Q&A
    let recommendation = IntentMatcherService.matchIntent(
      messageText,
      conversation.id,
      request.documentContext
    );

    const conversationMessages: AiChatMessage[] = [
      ...priorHistory,
      { role: "user", content: messageText },
    ];

    // If an AI provider is configured and reachable, generate response for both matched features and general questions
    if (AiProviderManager.isConfigured()) {
      try {
        const isLive = await this.checkAiAvailability();
        if (isLive) {
          recommendation = await this.enhanceWithAi(
            messageText,
            recommendation,
            conversationMessages,
            request
          );
        }
      } catch (err: any) {
        // Log & gracefully continue with safe deterministic fallback (never claiming AI output)
        console.warn(
          "[AssistantService] AI response failed, using safe deterministic fallback:",
          err?.message || "Unknown AI error"
        );
      }
    }

    // 4. Persist Assistant Response & Recommendation
    await prisma.assistantMessage.create({
      data: {
        conversationId: conversation.id,
        sender: "ASSISTANT",
        content: recommendation.explanation,
        detectedIntent: recommendation.detectedIntent,
        confidence: recommendation.confidence,
        recommendedFeatureId: recommendation.recommendedFeature?.id || null,
        navigationRoute: recommendation.navigationRoute || null,
        needsClarification: recommendation.needsClarification,
        metadata: {
          alternativeFeatures: recommendation.alternativeFeatures,
          requiredInputs: recommendation.requiredInputs,
          workflowSteps: recommendation.workflowSteps,
          clarificationQuestions: recommendation.clarificationQuestions || [],
        } as any,
      },
    });

    // Enforce safety cap on workflow steps
    if (recommendation.workflowSteps && recommendation.workflowSteps.length > 5) {
      recommendation.workflowSteps = recommendation.workflowSteps.slice(0, 5);
    }

    // Update conversation timestamp
    await prisma.assistantConversation.update({
      where: { id: conversation.id },
      data: { updatedAt: new Date() },
    });

    // 5. Atomically Record Consumed Usage & Attach Updated Entitlements
    const updatedUsage = await AssistantUsageService.recordConsumedUsage(userId, {
      messages: 1,
      voiceSeconds: request.voiceDurationSeconds || 0,
      recommendations: recommendation.recommendedFeature ? 1 : 0,
      workflows: recommendation.detectedIntent === "multi_step_workflow" ? 1 : 0,
      summaries: recommendation.detectedIntent === "summarize_document" ? 1 : 0,
      conversationId: conversation.id,
    });

    recommendation.usage = updatedUsage;

    return recommendation;
  }

  /**
   * Loads recent persisted messages for a conversation in chronological order.
   */
  private static async loadConversationHistory(
    conversationId: string
  ): Promise<AiChatMessage[]> {
    const recentRows = await prisma.assistantMessage.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take: this.HISTORY_MESSAGE_LIMIT,
      select: {
        sender: true,
        content: true,
      },
    });

    return recentRows
      .reverse()
      .filter((row) => typeof row.content === "string" && row.content.trim().length > 0)
      .map((row) => ({
        role: row.sender === "ASSISTANT" ? "assistant" : "user",
        content: row.content.trim(),
      }));
  }

  /**
   * Generates an AI response using conversation history while strictly preserving
   * verified navigation routes, registered feature definitions, and safe tool boundaries.
   */
  private static async enhanceWithAi(
    prompt: string,
    base: RecommendationResult,
    messages: AiChatMessage[],
    request: AssistantChatRequest
  ): Promise<RecommendationResult> {
    const isMatchedFeature = base.confidence >= 0.35 && base.detectedIntent !== "unknown_intent";
    const docContextNote = request.documentContext?.fileName
      ? `Attached document metadata: fileName="${request.documentContext.fileName}", mimeType="${request.documentContext.mimeType || "unknown"}".`
      : "No document is currently attached.";

    let systemPrompt: string;
    if (isMatchedFeature) {
      const workflowNote =
        base.workflowSteps && base.workflowSteps.length > 0
          ? `Workflow steps: ${base.workflowSteps
              .map((s) => `${s.stepNumber}. ${s.name}`)
              .join(" -> ")}.`
          : "";

      systemPrompt = `You are the JM Doxs (Vertex Docs) AI Assistant on mobile.
${docContextNote}
The deterministic intent matcher identified:
- Intent: ${base.detectedIntent}
- Recommended Feature: ${base.recommendedFeature?.name || "None"} (ID: ${base.recommendedFeature?.id || "none"})
- Needs Clarification: ${base.needsClarification}
${workflowNote}

Rules:
1. Provide a clear, friendly 2-3 sentence response explaining why the recommended feature or workflow fits the user's request and what they can do next.
2. If Needs Clarification is true, briefly ask the user which specific action they want.
3. Do NOT claim that you already compressed, merged, converted, translated, or modified any file.
4. Keep the response concise and return only the assistant reply text.`;
    } else {
      systemPrompt = `You are the JM Doxs (Vertex Docs) AI Assistant on mobile.
${docContextNote}
JM Doxs provides PDF tools (merge, split, organize, compress, repair, rotate, watermark, page numbers, redact, protect, unlock, sign), document conversions (Word, Excel, PowerPoint, JPG, HTML, Markdown), OCR, and AI document intelligence (summarizer, translator, Q&A).

Rules:
1. Answer the user's general or document-related question helpfully, accurately, and concisely using conversation history when relevant.
2. If the user asks about a PDF or document task, explain how JM Doxs can help or ask clarifying questions.
3. Never claim to have executed any file operation, command, or PDF tool.
4. If a request is unclear or outside what you can verify, respond honestly and gracefully.
5. Keep responses concise and return only the assistant reply text.`;
    }

    const timeoutMs = Math.min(env.GEMINI_TIMEOUT_MS || 30000, 25000);
    const aiResult = await AiProviderManager.generateCompletion(prompt, {
      systemPrompt,
      messages,
      temperature: 0.3,
      maxTokens: isMatchedFeature ? 220 : 450,
      timeoutMs,
    });

    const replyText = aiResult?.text?.trim();
    if (replyText && replyText.length > 0 && replyText !== prompt.trim()) {
      return {
        ...base,
        explanation: replyText,
      };
    }

    return base;
  }

  private static isAiReachable: boolean | null = null;
  private static lastAiCheckTime: number = 0;

  /**
   * Verifies if the active configured AI provider in AiProviderManager is available.
   */
  private static async checkAiAvailability(): Promise<boolean> {
    const activeProvider = AiProviderManager.resolveProvider();
    if (activeProvider === "none" || !AiProviderManager.isConfigured()) {
      return false;
    }

    if (activeProvider === "gemini" || activeProvider === "openai") {
      return true;
    }

    const now = Date.now();
    if (this.isAiReachable !== null && now - this.lastAiCheckTime < 30000) {
      return this.isAiReachable;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 400);
      const baseUrl = (env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
      clearTimeout(timeout);
      this.isAiReachable = res.ok;
    } catch {
      this.isAiReachable = false;
    }
    this.lastAiCheckTime = now;
    return this.isAiReachable;
  }

  /**
   * Retrieves list of assistant conversations for the authenticated user.
   */
  public static async listConversations(userId: string) {
    const conversations = await prisma.assistantConversation.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      include: {
        _count: {
          select: { messages: true },
        },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            content: true,
            createdAt: true,
            sender: true,
          },
        },
      },
    });

    return conversations.map((c) => ({
      id: c.id,
      title: c.title,
      messageCount: c._count.messages,
      lastMessage: c.messages[0] || null,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));
  }

  /**
   * Retrieves full conversation details including messages with user isolation.
   */
  public static async getConversationById(
    userId: string,
    conversationId: string
  ) {
    const conversation = await prisma.assistantConversation.findFirst({
      where: {
        id: conversationId,
        userId,
      },
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
        },
        feedback: {
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!conversation) {
      throw new AppError(404, "NotFound", "Conversation not found");
    }

    return conversation;
  }

  /**
   * Deletes a conversation and all associated messages/feedback.
   */
  public static async deleteConversation(
    userId: string,
    conversationId: string
  ) {
    const conversation = await prisma.assistantConversation.findFirst({
      where: {
        id: conversationId,
        userId,
      },
    });

    if (!conversation) {
      throw new AppError(404, "NotFound", "Conversation not found");
    }

    await prisma.assistantConversation.delete({
      where: { id: conversationId },
    });

    return { success: true, message: "Conversation deleted successfully" };
  }

  /**
   * Records user feedback on a recommendation or assistant conversation.
   */
  public static async recordFeedback(
    userId: string,
    request: AssistantFeedbackRequest
  ) {
    const conversation = await prisma.assistantConversation.findFirst({
      where: {
        id: request.conversationId,
        userId,
      },
    });

    if (!conversation) {
      throw new AppError(404, "NotFound", "Conversation not found");
    }

    const feedback = await prisma.assistantFeedback.create({
      data: {
        conversationId: request.conversationId,
        userId,
        messageId: request.messageId || null,
        rating: Math.max(1, Math.min(5, request.rating || 5)),
        helpful: request.helpful !== undefined ? request.helpful : true,
        comments: request.comments?.trim() || null,
      },
    });

    return feedback;
  }

  /**
   * Retrieves features from registry with optional filtering.
   */
  public static getFeatures(options?: {
    query?: string;
    category?: string;
    status?: string;
  }): FeatureDefinition[] {
    return FeatureRegistry.searchFeatures(options);
  }

  /**
   * Retrieves usage entitlements and remaining daily quotas for the user.
   */
  public static async getUsage(userId: string) {
    return await AssistantUsageService.getUsageStatus(userId);
  }
}
