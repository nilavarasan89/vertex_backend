import { z } from "zod";

export const createOrderSchema = z.object({
  planId: z.string().min(1, "planId cannot be empty"),
  notes: z.record(z.string(), z.string()).optional(),
});

export const verifyPaymentSchema = z.object({
  orderId: z.string().min(1, "orderId cannot be empty"),
  paymentId: z.string().min(1, "paymentId cannot be empty"),
  signature: z.string().min(1, "signature cannot be empty"),
  sandboxVerification: z.boolean().optional(),
});

export const getPaymentByIdSchema = z.object({
  id: z.string().uuid("Payment ID must be a valid UUID"),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
export type GetPaymentByIdInput = z.infer<typeof getPaymentByIdSchema>;
