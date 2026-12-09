import { z } from "zod";

export const createConversationSchema = z.object({
  documentId: z
    .string()
    .uuid("Invalid document ID format")
    .optional()
    .nullable(),
  title: z
    .string()
    .trim()
    .min(1, "Title cannot be empty")
    .max(120, "Title must not exceed 120 characters")
    .optional(),
});

export const sendMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "Message content cannot be empty")
    .max(4000, "Message content must not exceed 4000 characters"),
});

export const conversationIdParamSchema = z.object({
  id: z.string().uuid("Invalid conversation ID format"),
});

export const documentIdParamSchema = z.object({
  id: z.string().uuid("Invalid document ID format"),
});

export const jobIdParamSchema = z.object({
  id: z.string().uuid("Invalid job ID format"),
});

export type CreateConversationInput = z.infer<typeof createConversationSchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
