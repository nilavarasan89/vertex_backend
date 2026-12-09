import { z } from "zod";

export const updateProfileSchema = z.object({
  fullName: z.string().trim().max(100).optional(),
  avatarUrl: z.string().optional().nullable(),
  preferences: z.record(z.string(), z.any()).optional().nullable(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
