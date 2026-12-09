import { Request, Response, NextFunction } from "express";
import fs from "fs";
import { AppError } from "../errors/app-error";
import { OcrService } from "../services/ocr.service";
import { DocumentService } from "../services/document.service";
import { prisma } from "../lib/prisma";

export class OcrController {
  private static async getSourceBuffer(
    req: Request
  ): Promise<{ buffer: Buffer; originalName: string }> {
    const file = req.file;
    const documentId = req.body?.documentId;

    if (file) {
      if (!fs.existsSync(file.path)) {
        throw new AppError(400, "BadRequest", "Uploaded file could not be read.");
      }
      const buffer = await fs.promises.readFile(file.path);
      return { buffer, originalName: file.originalname };
    }

    if (documentId && req.user) {
      const doc = await DocumentService.getDocumentBuffer(documentId, req.user.id);
      return { buffer: doc.buffer, originalName: doc.originalName || doc.fileName };
    }

    throw new AppError(400, "BadRequest", "Either a PDF file upload or a valid documentId is required.");
  }

  private static async cleanupFiles(...files: (Express.Multer.File | undefined)[]): Promise<void> {
    for (const f of files) {
      if (f && fs.existsSync(f.path)) {
        try {
          await fs.promises.unlink(f.path);
        } catch (_) {}
      }
    }
  }

  /**
   * 1. POST /api/ocr/upload
   * Validates uploaded PDF, registers basic metadata, and returns initial inspection.
   */
  public static async upload(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await OcrController.getSourceBuffer(req);

      const analysis = await OcrService.analyzePdf(buffer);

      res.status(200).json({
        message: "PDF uploaded and validated successfully.",
        filename: originalName,
        sizeBytes: buffer.length,
        totalPages: analysis.totalPages,
        analysis,
      });
    } catch (err) {
      next(err);
    } finally {
      await OcrController.cleanupFiles(req.file);
    }
  }

  /**
   * 2. POST /api/ocr/analyze
   * Deep structural scan: scanned vs digital pages, rotation angles, recommendations.
   */
  public static async analyze(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer } = await OcrController.getSourceBuffer(req);

      const analysis = await OcrService.analyzePdf(buffer);

      res.status(200).json({
        status: "success",
        data: analysis,
      });
    } catch (err) {
      next(err);
    } finally {
      await OcrController.cleanupFiles(req.file);
    }
  }

  /**
   * 3. POST /api/ocr/detect-language
   * Automatically identifies single or mixed languages from representative text samples.
   */
  public static async detectLanguage(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer } = await OcrController.getSourceBuffer(req);

      const analysis = await OcrService.analyzePdf(buffer);

      res.status(200).json({
        status: "success",
        detectedLanguages: analysis.detectedLanguages,
        isMixed: analysis.isMixedLanguage,
      });
    } catch (err) {
      next(err);
    } finally {
      await OcrController.cleanupFiles(req.file);
    }
  }

  /**
   * 4. POST /api/ocr/process
   * Complete OCR pipeline: extracts text, embeds searchable layer, generates DOCX/PDF.
   */
  public static async process(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await OcrController.getSourceBuffer(req);

      const mode: "standard" | "advanced" = req.body?.mode === "advanced" ? "advanced" : "standard";
      let languages: string[] = ["eng"];
      if (req.body?.languages) {
        languages = Array.isArray(req.body.languages)
          ? req.body.languages
          : typeof req.body.languages === "string"
          ? req.body.languages.split(",").map((s: string) => s.trim())
          : ["eng"];
      }

      // Check premium entitlement for Advanced OCR
      if (mode === "advanced") {
        const user = await prisma.user.findUnique({ where: { id: req.user.id } });
        const isPro = user?.storagePlan === "PRO" || user?.subscriptionStatus === "ACTIVE";
        if (!isPro) {
          throw new AppError(403, "PaymentRequired", "Advanced OCR with deskewing and layout analysis requires a PRO subscription.");
        }
      }

      const result = await OcrService.processOcr(buffer, {
        userId: req.user.id,
        originalName,
        mode,
        languages,
        saveToVault: req.body?.saveToVault !== "false" && req.body?.saveToVault !== false,
      });

      res.status(200).json({
        message: `OCR completed successfully (${result.totalWords} words recognized).`,
        data: {
          totalWords: result.totalWords,
          scannedPagesCount: result.scannedPagesCount,
          detectedLanguages: result.detectedLanguages,
          pages: result.pages,
          fullText: result.fullText,
          savedDocument: result.savedDocument,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      await OcrController.cleanupFiles(req.file);
    }
  }

  /**
   * 5. POST /api/ocr/extract-text
   * Text-only extraction endpoint returning plain text.
   */
  public static async extractText(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer } = await OcrController.getSourceBuffer(req);

      const result = await OcrService.processOcr(buffer, {
        userId: req.user.id,
        saveToVault: false,
      });

      res.status(200).json({
        status: "success",
        totalWords: result.totalWords,
        fullText: result.fullText,
        pages: result.pages,
      });
    } catch (err) {
      next(err);
    } finally {
      await OcrController.cleanupFiles(req.file);
    }
  }

  /**
   * 6. POST /api/ocr/searchable-pdf
   * Returns binary Searchable PDF directly for download or streaming.
   */
  public static async searchablePdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await OcrController.getSourceBuffer(req);

      const result = await OcrService.processOcr(buffer, {
        userId: req.user.id,
        originalName,
        saveToVault: false,
      });

      const baseName = originalName.replace(/\.pdf$/i, "");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}_searchable.pdf"`);
      res.status(200).send(result.searchablePdfBuffer);
    } catch (err) {
      next(err);
    } finally {
      await OcrController.cleanupFiles(req.file);
    }
  }

  /**
   * 7. POST /api/ocr/batch
   * Processes multiple documents in a single request (PRO only).
   */
  public static async batch(req: Request, res: Response, next: NextFunction): Promise<void> {
    const files = req.files as Express.Multer.File[] | undefined;
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      if (!files || files.length === 0) {
        throw new AppError(400, "BadRequest", "At least one PDF file is required for batch OCR.");
      }

      // Check premium entitlement
      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      const isPro = user?.storagePlan === "PRO" || user?.subscriptionStatus === "ACTIVE";
      if (!isPro) {
        throw new AppError(403, "PaymentRequired", "Batch OCR requires a PRO subscription.");
      }

      const results = [];
      for (const f of files) {
        const buf = await fs.promises.readFile(f.path);
        const res = await OcrService.processOcr(buf, {
          userId: req.user.id,
          originalName: f.originalname,
          saveToVault: true,
        });
        results.push({
          filename: f.originalname,
          totalWords: res.totalWords,
          scannedPages: res.scannedPagesCount,
          documentId: res.savedDocument?.id,
        });
      }

      res.status(200).json({
        message: `Batch OCR completed for ${results.length} documents.`,
        processedCount: results.length,
        results,
      });
    } catch (err) {
      next(err);
    } finally {
      if (files) {
        await OcrController.cleanupFiles(...files);
      }
    }
  }

  /**
   * 8. GET /api/ocr/jobs/:jobId
   */
  public static async getJob(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const jobId = String(req.params.jobId);
      const job = OcrService.getJob(jobId, req.user.id);
      if (!job) throw new AppError(404, "NotFound", "OCR job not found or access denied.");

      res.status(200).json({ status: "success", job });
    } catch (err) {
      next(err);
    }
  }

  /**
   * 9. POST /api/ocr/jobs/:jobId/cancel
   */
  public static async cancelJob(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const jobId = String(req.params.jobId);
      const cancelled = OcrService.cancelJob(jobId, req.user.id);
      if (!cancelled) throw new AppError(404, "NotFound", "OCR job not found or cannot be cancelled.");

      res.status(200).json({ message: "OCR job cancelled successfully." });
    } catch (err) {
      next(err);
    }
  }

  /**
   * 10. GET /api/ocr/jobs/:jobId/result
   */
  public static async getJobResult(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const jobId = String(req.params.jobId);
      const job = OcrService.getJob(jobId, req.user.id);
      if (!job) throw new AppError(404, "NotFound", "OCR job not found.");
      if (job.status !== "completed") {
        throw new AppError(400, "BadRequest", `Job is not completed yet (current status: ${job.status})`);
      }

      res.status(200).json({ status: "success", result: job.result });
    } catch (err) {
      next(err);
    }
  }
}
