import { Router } from "express";
import { AuthController } from "../controllers/auth.controller";
import { validateBody } from "../middlewares/validate.middleware";
import { authenticateToken } from "../middlewares/auth.middleware";
import {
  loginIpLimiter,
  loginAccountLimiter,
  registerLimiter,
  passwordResetRequestLimiter,
  passwordResetVerifyLimiter,
  passwordResetSubmitLimiter,
} from "../middlewares/rate-limiter";
import {
  registerSchema,
  loginSchema,
  refreshTokenSchema,
  forgotPasswordSchema,
  verifyResetOtpSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from "../schemas/auth.schema";

export const authRouter = Router();

// 1. Sensitive credential endpoints with targeted rate limiting
authRouter.post(
  "/register",
  registerLimiter,
  validateBody(registerSchema),
  AuthController.register
);

authRouter.post(
  "/login",
  loginIpLimiter,
  loginAccountLimiter,
  validateBody(loginSchema),
  AuthController.login
);

// 2. High-frequency non-credential & session endpoints (exempt from login-attempt quotas)
authRouter.post("/refresh", validateBody(refreshTokenSchema), AuthController.refresh);
authRouter.post("/logout", validateBody(refreshTokenSchema), AuthController.logout);
authRouter.get("/me", authenticateToken, AuthController.me);
authRouter.post("/heartbeat", authenticateToken, AuthController.heartbeat);

// 3. Password recovery endpoints with targeted rate limiting
authRouter.post(
  "/forgot-password",
  passwordResetRequestLimiter,
  validateBody(forgotPasswordSchema),
  AuthController.forgotPassword
);

authRouter.post(
  "/verify-reset-otp",
  passwordResetVerifyLimiter,
  validateBody(verifyResetOtpSchema),
  AuthController.verifyResetOtp
);

authRouter.post(
  "/reset-password",
  passwordResetSubmitLimiter,
  validateBody(resetPasswordSchema),
  AuthController.resetPassword
);

// Phase 7: Account security and session management
authRouter.post(
  "/change-password",
  authenticateToken,
  validateBody(changePasswordSchema),
  AuthController.changePassword
);
authRouter.get("/sessions", authenticateToken, AuthController.getSessions);
authRouter.delete("/sessions/:sessionId", authenticateToken, AuthController.revokeSession);
authRouter.post("/logout-all", authenticateToken, AuthController.logoutAll);
