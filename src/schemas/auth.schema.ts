import { z } from "zod";

export const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Invalid email format"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128, "Password must not exceed 128 characters"),
  fullName: z
    .string()
    .trim()
    .max(100, "Full name must not exceed 100 characters")
    .optional(),
  termsAccepted: z.literal(true, {
    message: "You must accept the Terms of Service to create an account.",
  }),
  privacyNoticeAcknowledged: z.literal(true, {
    message: "You must acknowledge reading the Privacy Notice to create an account.",
  }),
  termsVersion: z.string().trim().min(1).optional().default("1.0.0"),
  privacyPolicyVersion: z.string().trim().min(1).optional().default("1.0.0"),
  cloudAiConsent: z.boolean().optional().default(false),
  marketingOptIn: z.boolean().optional().default(false),
});

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Invalid email format"),
  password: z
    .string()
    .min(1, "Password is required"),
  deviceInfo: z.string().trim().max(255).optional(),
  ipAddress: z.string().trim().max(64).optional(),
});

export const refreshTokenSchema = z.object({
  refreshToken: z
    .string()
    .min(1, "Refresh token cannot be empty"),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Invalid email format"),
});

export const verifyResetOtpSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Invalid email format"),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be a 6-digit number"),
});

export const resetPasswordSchema = z.object({
  resetToken: z
    .string()
    .trim()
    .min(32, "Invalid or missing reset token")
    .max(256, "Invalid reset token"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters long")
    .max(128, "New password must not exceed 128 characters"),
});

export const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters long")
    .max(128, "New password must not exceed 128 characters"),
});

export const updateCloudAiConsentSchema = z.object({
  consent: z.boolean({ message: "consent boolean is required" }),
});

export const googleAuthSchema = z.object({
  idToken: z
    .string()
    .trim()
    .min(10, "Google ID token is required"),
  deviceInfo: z.string().trim().max(255).optional(),
  ipAddress: z.string().trim().max(64).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type GoogleAuthInput = z.infer<typeof googleAuthSchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type VerifyResetOtpInput = z.infer<typeof verifyResetOtpSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type UpdateCloudAiConsentInput = z.infer<typeof updateCloudAiConsentSchema>;
