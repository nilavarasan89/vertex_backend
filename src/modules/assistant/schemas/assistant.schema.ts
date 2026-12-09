import { z } from "zod";

export const chatRequestSchema = z.object({
  message: z
    .string()
    .min(1, "Message cannot be empty")
    .max(2000, "Message cannot exceed 2000 characters"),
  conversationId: z.string().uuid("Invalid conversation ID").optional(),
  documentContext: z
    .object({
      id: z.string().optional(),
      fileName: z.string().max(255).optional(),
      mimeType: z.string().max(100).optional(),
      sizeBytes: z.number().int().nonnegative().optional(),
    })
    .optional(),
  voiceDurationSeconds: z
    .number()
    .int()
    .min(0, "Voice duration must be non-negative")
    .max(3600, "Voice duration cannot exceed 3600 seconds")
    .optional(),
  inputType: z.enum(["text", "voice"]).optional().default("text"),
  language: z.string().max(10).optional(),
});

export const conversationIdParamSchema = z.object({
  id: z.string().uuid("Invalid conversation ID format"),
});

export const feedbackRequestSchema = z.object({
  conversationId: z.string().uuid("Invalid conversation ID format"),
  messageId: z.string().uuid("Invalid message ID format").optional(),
  rating: z
    .number()
    .int()
    .min(1, "Rating must be at least 1")
    .max(5, "Rating cannot exceed 5"),
  helpful: z.boolean(),
  comments: z.string().max(1000).optional(),
});

export const listFeaturesQuerySchema = z.object({
  query: z.string().optional(),
  category: z.string().optional(),
  status: z.enum(["AVAILABLE", "COMING_SOON", "UNAVAILABLE", "available", "coming_soon", "unavailable"]).optional(),
});
