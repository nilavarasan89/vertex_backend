import { z } from "zod";

export const createSignatureSchema = z.object({
  title: z.string().trim().min(1, "Signature title is required").max(100),
  signatureType: z.enum(["DRAWN", "IMAGE", "TYPED"]).default("DRAWN"),
  imageData: z.string().min(1, "Signature image data is required"), // Base64 Data URI
  isDefault: z.boolean().default(false),
});

export const updateSignatureSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  isDefault: z.boolean().optional(),
});

export type CreateSignatureInput = z.infer<typeof createSignatureSchema>;
export type UpdateSignatureInput = z.infer<typeof updateSignatureSchema>;
