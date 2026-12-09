import { Request, Response, NextFunction } from "express";
import { AuthService } from "../services/auth.service";
import { PresenceService } from "../services/presence.service";
import { resetAccountLoginAttempts } from "../middlewares/rate-limiter";

export class AuthController {
  public static async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.register(req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.login({
        ...req.body,
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });
      // Reset account failure counter on confirmed successful login
      if (req.body?.email && typeof req.body.email === "string") {
        resetAccountLoginAttempts(req.body.email);
      }
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.refreshToken(req.body.refreshToken);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.logout(req.body.refreshToken);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async me(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Identity is guaranteed by authenticateToken middleware attached to req.user
      const userId = req.user!.id;
      const user = await AuthService.getCurrentUser(userId);
      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  }

  public static async heartbeat(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const status = await PresenceService.recordHeartbeat(userId);
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  }

  public static async forgotPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.forgotPassword(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async verifyResetOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.verifyResetOtp(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async resetPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.resetPassword(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async changePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const result = await AuthService.changePassword(userId, req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async getSessions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const currentToken = (req.headers["x-refresh-token"] as string) || req.body?.refreshToken;
      const sessions = await AuthService.getSessions(userId, currentToken);
      res.status(200).json({ sessions });
    } catch (err) {
      next(err);
    }
  }

  public static async revokeSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const sessionId = Array.isArray(req.params.sessionId) ? req.params.sessionId[0] : req.params.sessionId;
      const result = await AuthService.revokeSession(userId, sessionId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  public static async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const result = await AuthService.logoutAll(userId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
}
