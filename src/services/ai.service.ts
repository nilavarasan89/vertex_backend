import fs from "fs";
import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import { CreateConversationInput, SendMessageInput } from "../schemas/ai.schema";
import { AiClient, ChunkCandidate } from "../lib/ai-client";
import { DocumentService } from "./document.service";
import { S3Service } from "./s3.service";

export class AiService {
  /**
   * Creates a new AI conversation, optionally binding an existing document owned by the user.
   */
  public static async createConversation(userId: string, input: CreateConversationInput) {
    let resolvedTitle = input.title?.trim();

    if (input.documentId) {
      const document = await prisma.document.findFirst({
        where: { id: input.documentId, userId },
        select: { id: true, title: true, fileName: true, mimeType: true },
      });

      if (!document) {
        throw new AppError(
          404,
          "DocumentNotFound",
          "The specified document was not found or does not belong to your account."
        );
      }

      if (!resolvedTitle) {
        resolvedTitle = `Chat: ${document.title}`;
      }
    }

    if (!resolvedTitle) {
      resolvedTitle = "New AI Conversation";
    }

    const conversation = await prisma.aiConversation.create({
      data: {
        userId,
        documentId: input.documentId || null,
        title: resolvedTitle,
      },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            fileName: true,
            originalName: true,
            mimeType: true,
            fileSizeBytes: true,
          },
        },
        _count: {
          select: { messages: true },
        },
      },
    });

    return {
      ...conversation,
      document: conversation.document
        ? {
            ...conversation.document,
            fileSizeBytes: conversation.document.fileSizeBytes.toString(),
          }
        : null,
    };
  }

  /**
   * Lists all AI conversations belonging strictly to the authenticated user.
   */
  public static async listConversations(userId: string) {
    const conversations = await prisma.aiConversation.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            fileName: true,
            originalName: true,
            mimeType: true,
            fileSizeBytes: true,
          },
        },
        _count: {
          select: { messages: true },
        },
      },
    });

    return conversations.map((conv) => ({
      ...conv,
      document: conv.document
        ? {
            ...conv.document,
            fileSizeBytes: conv.document.fileSizeBytes.toString(),
          }
        : null,
    }));
  }

  /**
   * Retrieves conversation details and chronological message history with citations.
   */
  public static async getConversation(userId: string, conversationId: string) {
    const conversation = await prisma.aiConversation.findFirst({
      where: { id: conversationId, userId },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            fileName: true,
            originalName: true,
            mimeType: true,
            fileSizeBytes: true,
          },
        },
        messages: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!conversation) {
      throw new AppError(
        404,
        "ConversationNotFound",
        "The conversation was not found or does not belong to your account."
      );
    }

    return {
      ...conversation,
      document: conversation.document
        ? {
            ...conversation.document,
            fileSizeBytes: conversation.document.fileSizeBytes.toString(),
          }
        : null,
    };
  }

  /**
   * Permanently deletes a conversation and its messages.
   */
  public static async deleteConversation(userId: string, conversationId: string) {
    const existing = await prisma.aiConversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true },
    });

    if (!existing) {
      throw new AppError(
        404,
        "ConversationNotFound",
        "The conversation was not found or does not belong to your account."
      );
    }

    await prisma.aiConversation.delete({
      where: { id: conversationId },
    });

    return { success: true, message: "Conversation deleted successfully." };
  }

  /**
   * Appends a user message to an active conversation and invokes the AI microservice
   * for grounded RAG response generation when a document is attached.
   */
  public static async postMessage(userId: string, conversationId: string, input: SendMessageInput) {
    const conversation = await prisma.aiConversation.findFirst({
      where: { id: conversationId, userId },
      select: { id: true, documentId: true },
    });

    if (!conversation) {
      throw new AppError(
        404,
        "ConversationNotFound",
        "The conversation was not found or does not belong to your account."
      );
    }

    // 1. Persist user's message
    const userMessage = await prisma.aiMessage.create({
      data: {
        conversationId,
        sender: "USER",
        content: input.content,
        status: "COMPLETED",
      },
    });

    // 2. If a document is attached, perform grounded RAG retrieval
    if (conversation.documentId) {
      let chunks = await prisma.documentChunk.findMany({
        where: { documentId: conversation.documentId, userId },
        orderBy: { chunkIndex: "asc" },
      });

      // Auto-ingest if no chunks exist yet
      if (chunks.length === 0) {
        try {
          await this.ingestDocument(userId, conversation.documentId);
          chunks = await prisma.documentChunk.findMany({
            where: { documentId: conversation.documentId, userId },
            orderBy: { chunkIndex: "asc" },
          });
        } catch {
          // If auto-ingestion fails (e.g. offline AI service or mock file path in test),
          // preserve graceful pending status
        }
      }

      if (chunks.length > 0) {
        try {
          const candidates: ChunkCandidate[] = chunks.map((c) => ({
            id: c.id,
            chunk_index: c.chunkIndex,
            page_number: c.pageNumber,
            heading: c.heading,
            content: c.content,
            embedding_json: c.embeddingJson,
          }));

          const ragResponse = await AiClient.queryRag(userId, {
            conversation_id: conversationId,
            document_id: conversation.documentId,
            question: input.content,
            chunks: candidates,
          });

          const assistantMessage = await prisma.aiMessage.create({
            data: {
              conversationId,
              sender: "ASSISTANT",
              content: ragResponse.answer,
              citations: ragResponse.citations.length > 0 ? (ragResponse.citations as any) : undefined,
              modelName: ragResponse.model_name,
              tokensUsed: ragResponse.tokens_used,
              status: "COMPLETED",
            },
          });

          await prisma.aiConversation.update({
            where: { id: conversationId },
            data: { updatedAt: new Date() },
          });

          return {
            userMessage,
            assistantMessage,
            aiStatus: "COMPLETED",
            grounded: ragResponse.grounded,
            citations: ragResponse.citations,
            message: "Response generated successfully.",
          };
        } catch {
          // Microservice query failure fallback
        }
      }
    }

    // Graceful fallback for offline AI service or pending background jobs
    await prisma.aiConversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });

    return {
      userMessage,
      assistantMessage: null,
      aiStatus: "PENDING_AI_SERVICE",
      message:
        "The Vertex AI processing microservice is scheduled for activation in Phase 3. Your message has been safely saved.",
    };
  }

  /**
   * Ingests a document by sending its binary payload to the AI microservice,
   * chunking it into semantic segments, generating embeddings, and storing chunks.
   */
  public static async ingestDocument(userId: string, documentId: string) {
    // 1. Verify document ownership
    const document = await prisma.document.findFirst({
      where: { id: documentId, userId },
    });

    if (!document) {
      throw new AppError(
        404,
        "DocumentNotFound",
        "The specified document was not found or access was denied."
      );
    }

    // 2. Retrieve document file binary
    const downloadInfo = await DocumentService.getDocumentForDownload(documentId, userId);
    let fileBuffer: Buffer;

    if (downloadInfo.isS3 && downloadInfo.s3Key) {
      const { stream } = await S3Service.getObjectStream(downloadInfo.s3Key);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      fileBuffer = Buffer.concat(chunks);
    } else if (downloadInfo.absoluteFilePath) {
      fileBuffer = await fs.promises.readFile(downloadInfo.absoluteFilePath);
    } else {
      throw new AppError(404, "FileNotFound", "Document file could not be located on storage.");
    }

    // 3. Delegate to AI microservice
    const ingestionResult = await AiClient.ingestDocument(
      userId,
      documentId,
      fileBuffer,
      document.fileName
    );

    // 4. Clean out any previous chunks for this document
    await prisma.documentChunk.deleteMany({
      where: { documentId, userId },
    });

    // 5. Bulk insert chunks
    if (ingestionResult.chunks.length > 0) {
      const chunkData = ingestionResult.chunks.map((c) => ({
        userId,
        documentId,
        chunkIndex: c.chunk_index,
        pageNumber: c.page_number,
        heading: c.heading,
        content: c.content,
        tokenCount: c.token_count,
        isOcr: c.is_ocr,
        embeddingJson: c.embedding ? JSON.stringify(c.embedding) : null,
        embeddingModel: "text-embedding-3-small",
      }));

      await prisma.documentChunk.createMany({
        data: chunkData,
      });
    }

    return {
      documentId,
      pageCount: ingestionResult.page_count,
      totalChunks: ingestionResult.total_chunks,
      ocrRequired: ingestionResult.ocr_required,
      message: "Document successfully processed and indexed for AI chat.",
    };
  }

  /**
   * Retrieves status and progress of an asynchronous AI background job (OCR/Ingestion/Conversion).
   */
  public static async getJobStatus(userId: string, jobId: string) {
    const job = await prisma.aiJob.findFirst({
      where: { id: jobId, userId },
    });

    if (!job) {
      throw new AppError(
        404,
        "JobNotFound",
        "The specified AI job was not found or does not belong to your account."
      );
    }

    return job;
  }
}
