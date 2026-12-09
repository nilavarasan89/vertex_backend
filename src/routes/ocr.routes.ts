import { Router } from "express";
import { authenticateToken } from "../middlewares/auth.middleware";
import { pdfUpload, documentUpload } from "../middlewares/upload.middleware";
import { OcrController } from "../controllers/ocr.controller";

export const ocrRouter = Router();

// All OCR endpoints require JWT authentication
ocrRouter.use(authenticateToken);

// 1. Upload & Initial Inspection
ocrRouter.post("/upload", pdfUpload.single("file"), OcrController.upload);

// 2. Intelligent Document Analysis (scanned vs digital, orientation, quality)
ocrRouter.post("/analyze", pdfUpload.single("file"), OcrController.analyze);

// 3. Automatic Language Detection
ocrRouter.post("/detect-language", pdfUpload.single("file"), OcrController.detectLanguage);

// 4. Complete OCR Processing
ocrRouter.post("/process", pdfUpload.single("file"), OcrController.process);

// 5. Plain Text Extraction
ocrRouter.post("/extract-text", pdfUpload.single("file"), OcrController.extractText);

// 6. Searchable PDF Direct Download
ocrRouter.post("/searchable-pdf", pdfUpload.single("file"), OcrController.searchablePdf);

// 7. Batch OCR (PRO Only)
ocrRouter.post("/batch", pdfUpload.array("files", 20), OcrController.batch);

// 8. Background Job Tracking
ocrRouter.get("/jobs/:jobId", OcrController.getJob);

// 9. Cancel Background Job
ocrRouter.post("/jobs/:jobId/cancel", OcrController.cancelJob);

// 10. Background Job Result
ocrRouter.get("/jobs/:jobId/result", OcrController.getJobResult);
