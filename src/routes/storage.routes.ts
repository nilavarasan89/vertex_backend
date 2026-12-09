import { Router } from "express";
import { authenticateToken } from "../middlewares/auth.middleware";
import { requireCloudAccess } from "../middlewares/subscription.middleware";
import { StorageController } from "../controllers/storage.controller";

export const storageRouter = Router();

// All storage routes require authentication
storageRouter.use(authenticateToken);

// GET /api/storage/status - Report cloud storage status (driver, S3 ap-south-1 readiness)
storageRouter.get("/status", StorageController.getStatus);

// POST/GET /api/storage/test-connection - Active end-to-end S3 connectivity test
storageRouter.post("/test-connection", StorageController.testConnection);
storageRouter.get("/test-connection", StorageController.testConnection);

// Cloud-specific routes require active cloud subscription access
storageRouter.use(requireCloudAccess);

// GET /api/storage/usage - Live cloud quota usage
storageRouter.get("/usage", StorageController.getUsage);
