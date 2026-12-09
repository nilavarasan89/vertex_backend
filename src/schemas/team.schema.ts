import { z } from "zod";

export const createTeamSchema = z.object({
  name: z.string().trim().min(2, "Team name must be at least 2 characters").max(100),
  description: z.string().trim().max(500).optional(),
  avatarUrl: z.string().optional().nullable(),
});

export const updateTeamSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  avatarUrl: z.string().optional().nullable(),
});

export const inviteMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email format"),
  role: z.enum(["ADMIN", "EDITOR", "VIEWER", "MEMBER"]).default("MEMBER"),
});

export const respondInvitationSchema = z.object({
  accept: z.boolean(),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(["ADMIN", "EDITOR", "VIEWER", "MEMBER"]),
});

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;
export type RespondInvitationInput = z.infer<typeof respondInvitationSchema>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
