import { Request, Response, NextFunction } from "express";
import { StorageService } from "../services/storage.service";
import { S3Service } from "../services/s3.service";
import { AppError } from "../errors/app-error";

export class StorageController {
  /**
   * GET /api/storage/status
   * Reports cloud storage provider driver (S3 vs local) and configuration status.
   */
  public static async getStatus(_req: Request, res: Response): Promise<void> {
    res.status(200).json(S3Service.getStatus());
  }

  /**
   * POST /api/storage/test-connection
   * Runs an active end-to-end S3 connectivity test (upload, head, download, presign, delete).
   */
  public static async testConnection(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await S3Service.testS3ConnectionAndOperations();
      res.status(result.success ? 200 : (result.operations.upload ? 502 : 503)).json(result);
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/storage/usage
   * Returns current cloud storage consumption, 100 MiB quota, remaining space and percentage.
   */
  public static async getUsage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      const usage = await StorageService.getUserStorageUsage(req.user.id);

      res.status(200).json(usage);
    } catch (err) {
      next(err);
    }
  }
}
