import { Request, Response, NextFunction } from "express";
import fs from "fs";
import path from "path";
import { ProfileService } from "../services/profile.service";
import { AppError } from "../errors/app-error";
import { env } from "../config/environment";

export class ProfileController {
  public static async getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const profile = await ProfileService.getProfile(userId);
      res.status(200).json({ success: true, data: profile });
    } catch (err) {
      next(err);
    }
  }

  public static async updateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const updated = await ProfileService.updateProfile(userId, req.body);
      res.status(200).json({ success: true, message: "Profile updated successfully", data: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async uploadAvatar(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      let avatarUrl = req.body.avatarUrl;

      if (req.file) {
        // Read into base64 data URI for instant cross-device rendering without static file server friction
        const fileBuffer = fs.readFileSync(req.file.path);
        const mimeType = req.file.mimetype || "image/png";
        avatarUrl = `data:${mimeType};base64,${fileBuffer.toString("base64")}`;

        // Clean up temporary file
        try {
          fs.unlinkSync(req.file.path);
        } catch (_) {}
      }

      if (!avatarUrl) {
        throw new AppError(400, "BadRequest", "No image file or avatarUrl provided");
      }

      const result = await ProfileService.updateAvatar(userId, avatarUrl);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async deleteAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const result = await ProfileService.deleteAccount(userId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
}
