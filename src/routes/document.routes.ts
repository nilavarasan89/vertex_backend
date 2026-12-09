import { Router } from "express";
import { authenticateToken } from "../middlewares/auth.middleware";
import { requireCloudAccess } from "../middlewares/subscription.middleware";
import { pdfUpload, documentUpload } from "../middlewares/upload.middleware";
import { DocumentController } from "../controllers/document.controller";

export const documentRouter = Router();

// All document routes require authentication and active cloud subscription access
documentRouter.use(authenticateToken);
documentRouter.use(requireCloudAccess);

// POST /api/documents/upload - Upload single document to cloud vault
documentRouter.post(
  "/upload",
  documentUpload.single("file"),
  DocumentController.upload
);

// POST /api/documents/merge - Upload & merge multiple PDFs
documentRouter.post(
  "/merge",
  pdfUpload.array("files", 20),
  DocumentController.merge
);

// GET /api/documents - List all user documents
documentRouter.get("/", DocumentController.list);

// GET /api/documents/:id - Get metadata of a single document
documentRouter.get("/:id", DocumentController.getById);

// GET /api/documents/:id/download - Securely stream / download document
documentRouter.get("/:id/download", DocumentController.download);

// GET /api/documents/:id/presigned-url - Generate temporary S3 presigned URL
documentRouter.get("/:id/presigned-url", DocumentController.getPresignedUrl);

// DELETE /api/documents/:id - Delete document and underlying file
documentRouter.delete("/:id", DocumentController.delete);
