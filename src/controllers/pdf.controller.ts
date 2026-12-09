import { Request, Response, NextFunction } from "express";
import fs from "fs";
import { PdfService, OrganizePageSpec } from "../services/pdf.service";
import { PdfAdvancedService } from "../services/pdf-advanced.service";
import { PdfEditingService } from "../services/pdf-editing.service";
import { PdfSecurityService } from "../services/pdf-security.service";
import { DocumentService } from "../services/document.service";
import { AppError } from "../errors/app-error";

export class PdfController {
  /**
   * Helper to retrieve PDF buffer either from uploaded multer file or from existing Cloud Vault document.
   */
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

    throw new AppError(
      400,
      "BadRequest",
      "No PDF file provided. Please attach a file under 'file' or provide a valid 'documentId'."
    );
  }

  /**
   * Cleans up temporary uploaded files safely.
   */
  private static async cleanupFiles(files?: Express.Multer.File[] | Express.Multer.File): Promise<void> {
    if (!files) return;
    const list = Array.isArray(files) ? files : [files];
    for (const f of list) {
      if (f.path && fs.existsSync(f.path)) {
        await fs.promises.unlink(f.path).catch(() => {});
      }
    }
  }

  /**
   * 1. POST /api/pdf/merge
   */
  public static async merge(req: Request, res: Response, next: NextFunction): Promise<void> {
    const files = req.files as Express.Multer.File[] | undefined;
    const documentIds = req.body?.documentIds;

    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      const buffersToMerge: { buffer: Buffer; originalName: string }[] = [];

      // Add uploaded files
      if (files && files.length > 0) {
        for (const file of files) {
          const buf = await fs.promises.readFile(file.path);
          buffersToMerge.push({ buffer: buf, originalName: file.originalname });
        }
      }

      // Add documents from cloud vault
      if (documentIds) {
        const ids: string[] = Array.isArray(documentIds)
          ? documentIds
          : typeof documentIds === "string"
          ? documentIds.split(",").map((s) => s.trim()).filter(Boolean)
          : [];

        for (const docId of ids) {
          const doc = await DocumentService.getDocumentBuffer(docId, req.user.id);
          buffersToMerge.push({ buffer: doc.buffer, originalName: doc.originalName || doc.fileName });
        }
      }

      if (buffersToMerge.length < 2) {
        throw new AppError(400, "BadRequest", "At least 2 PDF files are required to merge.");
      }

      const title = typeof req.body.title === "string" ? req.body.title : undefined;
      const { mergedBytes, totalPages } = await PdfService.mergePdfBuffers(buffersToMerge);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, mergedBytes, {
        title: title || `Merged Document - ${buffersToMerge.length} files`,
        originalName: `${title || "Merged_Document"}.pdf`,
        description: `Merged from ${buffersToMerge.length} source documents (${totalPages} total pages)`,
      });

      res.status(201).json({
        message: "PDF documents merged successfully",
        document: {
          ...savedDoc,
          totalPages,
          downloadUrl: `/api/documents/${savedDoc.id}/download`,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(files);
    }
  }

  /**
   * 2. POST /api/pdf/split
   */
  public static async split(req: Request, res: Response, next: NextFunction): Promise<void> {
    const file = req.file;
    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const mode = req.body.mode as "every_page" | "ranges" | "selected_pages" | undefined;
      const ranges = req.body.ranges as string | undefined;
      let pages: number[] | undefined;

      if (req.body.pages) {
        pages = Array.isArray(req.body.pages)
          ? req.body.pages.map((p: any) => parseInt(p, 10))
          : typeof req.body.pages === "string"
          ? req.body.pages.split(",").map((p: string) => parseInt(p.trim(), 10)).filter((n: number) => !isNaN(n))
          : undefined;
      }

      const splitResult = await PdfService.splitPdfBuffer(buffer, originalName, {
        mode,
        ranges,
        pages,
      });

      const savedDocs = [];
      for (const item of splitResult.documents) {
        const saved = await DocumentService.saveBufferAsDocument(req.user.id, item.bytes, {
          title: item.name.replace(/\.pdf$/i, ""),
          originalName: item.name,
          description: `Split partition (${item.pageCount} pages) from ${originalName}`,
        });
        savedDocs.push({
          ...saved,
          pageCount: item.pageCount,
          downloadUrl: `/api/documents/${saved.id}/download`,
        });
      }

      res.status(201).json({
        message: `PDF split successfully into ${savedDocs.length} documents`,
        documents: savedDocs,
        totalDocuments: savedDocs.length,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(file);
    }
  }

  /**
   * 3. POST /api/pdf/remove-pages
   */
  public static async removePages(req: Request, res: Response, next: NextFunction): Promise<void> {
    const file = req.file;
    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let pagesToRemove: number[] = [];
      const rawPages = req.body.pagesToRemove || req.body.pageNumbers || req.body.pages;

      if (Array.isArray(rawPages)) {
        pagesToRemove = rawPages.map((p: any) => parseInt(p, 10)).filter((n) => !isNaN(n));
      } else if (typeof rawPages === "string") {
        pagesToRemove = rawPages
          .split(",")
          .map((p: string) => parseInt(p.trim(), 10))
          .filter((n: number) => !isNaN(n));
      }

      if (pagesToRemove.length === 0) {
        throw new AppError(400, "BadRequest", "Please specify 1-based page numbers to remove.");
      }

      const title = typeof req.body.title === "string" ? req.body.title : undefined;
      const { bytes, totalPages } = await PdfService.removePagesFromPdf(
        buffer,
        originalName,
        pagesToRemove
      );

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, bytes, {
        title: title || `${originalName.replace(/\.pdf$/i, "")}_trimmed`,
        originalName: `${title || originalName.replace(/\.pdf$/i, "")}_pages_removed.pdf`,
        description: `Modified PDF with ${pagesToRemove.length} page(s) removed (${totalPages} remaining pages)`,
      });

      res.status(200).json({
        message: "Pages removed successfully",
        document: {
          ...savedDoc,
          totalPages,
          downloadUrl: `/api/documents/${savedDoc.id}/download`,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(file);
    }
  }

  /**
   * 4. POST /api/pdf/extract-pages
   */
  public static async extractPages(req: Request, res: Response, next: NextFunction): Promise<void> {
    const file = req.file;
    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let pagesToExtract: number[] = [];
      const rawPages = req.body.pagesToExtract || req.body.pageNumbers || req.body.pages;
      const ranges = req.body.ranges;

      if (ranges && typeof ranges === "string") {
        // Parse ranges like "1-3, 5"
        const parts = ranges.split(",").map((s) => s.trim()).filter(Boolean);
        for (const part of parts) {
          if (part.includes("-")) {
            const [s, e] = part.split("-").map((v) => parseInt(v.trim(), 10));
            if (!isNaN(s) && !isNaN(e) && s <= e) {
              for (let p = s; p <= e; p++) pagesToExtract.push(p);
            }
          } else {
            const p = parseInt(part, 10);
            if (!isNaN(p)) pagesToExtract.push(p);
          }
        }
      } else if (Array.isArray(rawPages)) {
        pagesToExtract = rawPages.map((p: any) => parseInt(p, 10)).filter((n) => !isNaN(n));
      } else if (typeof rawPages === "string") {
        pagesToExtract = rawPages
          .split(",")
          .map((p: string) => parseInt(p.trim(), 10))
          .filter((n: number) => !isNaN(n));
      }

      if (pagesToExtract.length === 0) {
        throw new AppError(400, "BadRequest", "Please specify pages or page ranges to extract.");
      }

      const title = typeof req.body.title === "string" ? req.body.title : undefined;
      const { bytes, totalPages } = await PdfService.extractPagesFromPdf(
        buffer,
        originalName,
        pagesToExtract
      );

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, bytes, {
        title: title || `${originalName.replace(/\.pdf$/i, "")}_extracted`,
        originalName: `${title || originalName.replace(/\.pdf$/i, "")}_extracted.pdf`,
        description: `Extracted ${pagesToExtract.length} pages from ${originalName}`,
      });

      res.status(201).json({
        message: "Pages extracted successfully",
        document: {
          ...savedDoc,
          totalPages,
          downloadUrl: `/api/documents/${savedDoc.id}/download`,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(file);
    }
  }

  /**
   * 5. POST /api/pdf/organize
   */
  public static async organize(req: Request, res: Response, next: NextFunction): Promise<void> {
    const file = req.file;
    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let specs: OrganizePageSpec[] = [];

      if (req.body.specs) {
        specs = typeof req.body.specs === "string" ? JSON.parse(req.body.specs) : req.body.specs;
      } else if (req.body.pageOrder) {
        const order = Array.isArray(req.body.pageOrder)
          ? req.body.pageOrder
          : typeof req.body.pageOrder === "string"
          ? req.body.pageOrder.split(",").map((p: string) => parseInt(p.trim(), 10))
          : [];

        const rotations = typeof req.body.rotations === "string"
          ? JSON.parse(req.body.rotations)
          : req.body.rotations || {};

        specs = order.map((pageNum: number) => {
          // If pageNum is 1-based, convert to 0-based
          const pIndex = pageNum > 0 ? pageNum - 1 : pageNum;
          return {
            pageIndex: pIndex,
            rotation: rotations[pageNum] || rotations[pIndex] || 0,
          };
        });
      }

      if (specs.length === 0) {
        throw new AppError(
          400,
          "BadRequest",
          "Organization plan is required (provide 'specs' or 'pageOrder')."
        );
      }

      const title = typeof req.body.title === "string" ? req.body.title : undefined;
      const { bytes, totalPages } = await PdfService.organizePdfBuffer(buffer, originalName, specs);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, bytes, {
        title: title || `${originalName.replace(/\.pdf$/i, "")}_organized`,
        originalName: `${title || originalName.replace(/\.pdf$/i, "")}_organized.pdf`,
        description: `Organized and restructured document (${totalPages} pages)`,
      });

      res.status(200).json({
        message: "PDF organized successfully",
        document: {
          ...savedDoc,
          totalPages,
          downloadUrl: `/api/documents/${savedDoc.id}/download`,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(file);
    }
  }

  /**
   * 6. POST /api/pdf/scan-to-pdf
   */
  public static async scanToPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    const files = req.files as Express.Multer.File[] | undefined;
    try {
      if (!req.user) {
        throw new AppError(401, "Unauthorized", "User is not authenticated");
      }

      if (!files || files.length === 0) {
        throw new AppError(400, "BadRequest", "No images provided for PDF conversion.");
      }

      const imageBuffers: { buffer: Buffer; mimeType: string; originalName?: string }[] = [];
      for (const f of files) {
        const buf = await fs.promises.readFile(f.path);
        imageBuffers.push({
          buffer: buf,
          mimeType: f.mimetype,
          originalName: f.originalname,
        });
      }

      const title = typeof req.body.title === "string" ? req.body.title : undefined;
      const pageSize = req.body.pageSize === "FIT" ? "FIT" : "A4";

      const { bytes, totalPages } = await PdfService.imagesToPdfBuffer(imageBuffers, { pageSize });

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, bytes, {
        title: title || `Scanned Document - ${files.length} pages`,
        originalName: `${title || "Scanned_Document"}.pdf`,
        description: `Generated from ${files.length} scanned images (${pageSize} format)`,
      });

      res.status(201).json({
        message: "Images converted to PDF successfully",
        document: {
          ...savedDoc,
          totalPages,
          downloadUrl: `/api/documents/${savedDoc.id}/download`,
        },
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(files);
    }
  }

  /**
   * 7. POST /api/pdf/compress
   */
  public static async compress(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);
      const level = (req.body?.level || "medium") as "low" | "medium" | "high";

      const result = await PdfAdvancedService.compressPdf(buffer, level);

      let savedDoc = null;
      if (req.body?.saveToVault !== "false" && req.body?.saveToVault !== false) {
        const baseName = originalName.replace(/\.pdf$/i, "");
        savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.compressedBuffer, {
          title: `${baseName} (Compressed - ${result.reductionPercentage}%)`,
          originalName: `${baseName}_compressed.pdf`,
          description: `PDF compressed with ${level} preset. Saved ${result.reductionPercentage}% space.`,
        });
      }

      res.status(200).json({
        message: result.isReduced
          ? `PDF compressed successfully (${result.reductionPercentage}% reduction)`
          : "PDF is already optimally compressed",
        originalSizeBytes: result.originalSizeBytes,
        compressedSizeBytes: result.compressedSizeBytes,
        reductionPercentage: result.reductionPercentage,
        isReduced: result.isReduced,
        level: result.level,
        document: savedDoc,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 8. POST /api/pdf/repair
   */
  public static async repair(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const result = await PdfAdvancedService.repairPdf(buffer);

      let savedDoc = null;
      if (result.isRepaired && result.repairedBuffer && req.body?.saveToVault !== "false" && req.body?.saveToVault !== false) {
        const baseName = originalName.replace(/\.pdf$/i, "");
        savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.repairedBuffer, {
          title: `${baseName} (Repaired)`,
          originalName: `${baseName}_repaired.pdf`,
          description: `Repaired document (${result.pageCount} pages recovered)`,
        });
      }

      res.status(result.isRepaired ? 200 : 422).json({
        message: result.isRepaired
          ? `PDF recovered successfully (${result.pageCount} pages)`
          : "PDF recovery was unsuccessful",
        isRepaired: result.isRepaired,
        originalSizeBytes: result.originalSizeBytes,
        repairedSizeBytes: result.repairedSizeBytes,
        pageCount: result.pageCount,
        repairsApplied: result.repairsApplied,
        diagnostics: result.diagnostics,
        document: savedDoc,
        error: result.error,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 9. POST /api/pdf/ocr
   */
  public static async ocr(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);
      const language = req.body?.language || "eng";

      const result = await PdfAdvancedService.ocrPdf(buffer, language);

      let savedDoc = null;
      if (req.body?.saveToVault !== "false" && req.body?.saveToVault !== false) {
        const baseName = originalName.replace(/\.pdf$/i, "");
        savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.searchablePdfBuffer, {
          title: `${baseName} (Searchable OCR)`,
          originalName: `${baseName}_searchable.pdf`,
          description: `Searchable PDF generated with OCR (${result.totalWords} words recognized)`,
        });
      }

      res.status(200).json({
        message: `OCR completed (${result.totalWords} words recognized, ${result.scannedPagesCount} scanned pages)`,
        pages: result.pages,
        totalWords: result.totalWords,
        scannedPagesCount: result.scannedPagesCount,
        document: savedDoc,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 10. POST /api/pdf/jpg-to-pdf
   */
  public static async jpgToPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    const files = req.files as Express.Multer.File[] | undefined;
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      if (!files || files.length === 0) {
        throw new AppError(400, "BadRequest", "At least one image file is required.");
      }

      const images: { buffer: Buffer; filename: string }[] = [];
      for (const f of files) {
        const buf = await fs.promises.readFile(f.path);
        images.push({ buffer: buf, filename: f.originalname });
      }

      const options = {
        orientation: req.body?.orientation,
        pageSize: req.body?.pageSize,
        margins: req.body?.margins,
        fit: req.body?.fit,
      };

      const result = await PdfAdvancedService.jpgToPdf(images, options);

      const title = req.body?.title || `Images to PDF (${images.length} images)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
        description: `Converted from ${images.length} images`,
      });

      res.status(201).json({
        message: "Images converted to PDF successfully",
        document: {
          ...savedDoc,
          totalPages: result.totalPages,
        },
        totalPages: result.totalPages,
        totalImages: result.totalImages,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(files);
    }
  }

  /**
   * 11. POST /api/pdf/word-to-pdf
   */
  public static async wordToPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const result = await PdfAdvancedService.wordToPdf(buffer, originalName);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title: result.title,
        originalName: `${result.title}.pdf`,
        description: `Converted from Word document (${originalName})`,
      });

      res.status(201).json({
        message: "Word document converted to PDF successfully",
        document: {
          ...savedDoc,
          totalPages: result.totalPages,
        },
        totalPages: result.totalPages,
        title: result.title,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 12. POST /api/pdf/powerpoint-to-pdf
   */
  public static async powerpointToPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const result = await PdfAdvancedService.powerpointToPdf(buffer, originalName);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title: result.title,
        originalName: `${result.title}.pdf`,
        description: `Converted from PowerPoint presentation (${originalName})`,
      });

      res.status(201).json({
        message: "PowerPoint presentation converted to PDF successfully",
        document: {
          ...savedDoc,
          totalSlides: result.totalSlides,
        },
        totalSlides: result.totalSlides,
        title: result.title,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 13. POST /api/pdf/excel-to-pdf
   */
  public static async excelToPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const options = {
        sheetNames: req.body?.sheetNames ? (Array.isArray(req.body.sheetNames) ? req.body.sheetNames : [req.body.sheetNames]) : undefined,
        orientation: req.body?.orientation,
        fitToPage: req.body?.fitToPage === "true" || req.body?.fitToPage === true,
      };

      const result = await PdfAdvancedService.excelToPdf(buffer, options);

      const baseName = originalName.replace(/\.(xlsx|xls)$/i, "");
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title: baseName,
        originalName: `${baseName}.pdf`,
        description: `Converted from Excel workbook (${result.sheetCount} sheets, ${result.totalRows} rows)`,
      });

      res.status(201).json({
        message: "Excel workbook converted to PDF successfully",
        document: savedDoc,
        sheetCount: result.sheetCount,
        totalRows: result.totalRows,
        sheetsConverted: result.sheetsConverted,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 14. POST /api/pdf/html-to-pdf
   */
  public static async htmlToPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");

      let htmlContent: string | Buffer = "";
      let title = req.body?.title || "Web Document";

      if (req.file) {
        htmlContent = await fs.promises.readFile(req.file.path);
        title = req.file.originalname.replace(/\.(html|htm)$/i, "");
      } else if (req.body?.html) {
        htmlContent = req.body.html;
      } else {
        throw new AppError(400, "BadRequest", "HTML content or .html file is required.");
      }

      const options = {
        pageSize: req.body?.pageSize,
        orientation: req.body?.orientation,
      };

      const result = await PdfAdvancedService.htmlToPdf(htmlContent, options);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${title}.pdf`,
        description: `Converted from HTML (${result.totalPages} pages)`,
      });

      res.status(201).json({
        message: "HTML converted to PDF successfully",
        document: {
          ...savedDoc,
          totalPages: result.totalPages,
        },
        totalPages: result.totalPages,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 15. POST /api/pdf/pdf-to-jpg
   */
  public static async pdfToJpg(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const options = {
        pages: req.body?.pages
          ? Array.isArray(req.body.pages)
            ? req.body.pages.map(Number)
            : String(req.body.pages).split(",").map((s) => parseInt(s.trim(), 10)).filter(Boolean)
          : undefined,
        format: req.body?.format === "png" ? ("png" as const) : ("jpg" as const),
        asZip: req.body?.asZip === "true" || req.body?.asZip === true || true,
      };

      const result = await PdfAdvancedService.pdfToJpg(buffer, options);

      let savedZipDoc = null;
      if (result.zipBuffer && req.body?.saveToVault !== "false" && req.body?.saveToVault !== false) {
        const baseName = originalName.replace(/\.pdf$/i, "");
        savedZipDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.zipBuffer, {
          title: `${baseName} (Images ZIP)`,
          originalName: `${baseName}_images.zip`,
          mimeType: "application/zip",
          description: `Archive of ${result.totalImages} images extracted from ${originalName}`,
        });
      }

      res.status(200).json({
        message: `Converted PDF to ${result.totalImages} image(s)`,
        totalImages: result.totalImages,
        images: result.images.map((img) => ({
          pageNumber: img.pageNumber,
          filename: img.filename,
          sizeBytes: img.buffer.length,
          mimeType: img.mimeType,
        })),
        document: savedZipDoc,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 16. POST /api/pdf/pdf-to-word
   */
  public static async pdfToWord(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const result = await PdfAdvancedService.pdfToWord(buffer, baseName);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.docxBuffer, {
        title: baseName,
        originalName: `${baseName}.docx`,
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        description: `Editable DOCX converted from ${originalName}`,
      });

      res.status(201).json({
        message: "PDF converted to editable Word document successfully",
        document: savedDoc,
        title: result.title,
        totalParagraphs: result.totalParagraphs,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 17. POST /api/pdf/pdf-to-powerpoint
   */
  public static async pdfToPowerpoint(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const result = await PdfAdvancedService.pdfToPowerpoint(buffer, baseName);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pptxBuffer, {
        title: baseName,
        originalName: `${baseName}.pptx`,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        description: `PowerPoint presentation converted from ${originalName} (${result.totalSlides} slides)`,
      });

      res.status(201).json({
        message: "PDF converted to PowerPoint presentation successfully",
        document: savedDoc,
        title: result.title,
        totalSlides: result.totalSlides,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 18. POST /api/pdf/pdf-to-excel
   */
  public static async pdfToExcel(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const result = await PdfAdvancedService.pdfToExcel(buffer, baseName);

      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.xlsxBuffer, {
        title: baseName,
        originalName: `${baseName}.xlsx`,
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        description: `Excel spreadsheet extracted from ${originalName} (${result.rowCount} rows, ${result.columnCount} columns)`,
      });

      res.status(201).json({
        message: "PDF converted to Excel spreadsheet successfully",
        document: savedDoc,
        rowCount: result.rowCount,
        columnCount: result.columnCount,
        previewRows: result.previewRows,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 19. POST /api/pdf/pdf-to-pdfa
   */
  public static async pdfToPdfA(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);
      const conformance = (req.body?.conformance || "PDF/A-1b") as "PDF/A-1b" | "PDF/A-2b";

      const result = await PdfAdvancedService.pdfToPdfA(buffer, conformance);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title: `${baseName} (${conformance})`,
        originalName: `${baseName}_pdfa.pdf`,
        description: `ISO 19005 archival document (${conformance} compliant)`,
      });

      res.status(200).json({
        message: `PDF converted to ${conformance} archival standard successfully`,
        document: savedDoc,
        conformance: result.conformance,
        isCompliant: result.isCompliant,
        validationReport: result.validationReport,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 20. POST /api/pdf/rotate
   */
  public static async rotate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const rotation = parseInt(req.body?.rotation || "90", 10);
      let pages: number[] | undefined;
      if (req.body?.pages) {
        pages = Array.isArray(req.body.pages)
          ? req.body.pages.map((p: any) => parseInt(p, 10))
          : typeof req.body.pages === "string"
          ? req.body.pages.split(",").map((s: string) => parseInt(s.trim(), 10)).filter((n: number) => !isNaN(n))
          : undefined;
      }

      const result = await PdfEditingService.rotatePdf(buffer, { rotation, pages }, originalName);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Rotated ${rotation}°)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${baseName}_rotated.pdf`,
        description: `Rotated ${result.rotatedPages.length} page(s) by ${rotation}°`,
      });

      res.status(200).json({
        message: "PDF pages rotated successfully",
        document: savedDoc,
        totalPages: result.totalPages,
        rotatedPages: result.rotatedPages,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 21. POST /api/pdf/page-numbers
   */
  public static async pageNumbers(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const position = req.body?.position;
      const format = req.body?.format;
      const startNumber = req.body?.startNumber !== undefined ? parseInt(req.body.startNumber, 10) : undefined;
      const fontSize = req.body?.fontSize !== undefined ? parseInt(req.body.fontSize, 10) : undefined;
      const colorHex = req.body?.colorHex;
      const margin = req.body?.margin !== undefined ? parseInt(req.body.margin, 10) : undefined;

      let pages: number[] | undefined;
      if (req.body?.pages) {
        pages = Array.isArray(req.body.pages)
          ? req.body.pages.map((p: any) => parseInt(p, 10))
          : typeof req.body.pages === "string"
          ? req.body.pages.split(",").map((s: string) => parseInt(s.trim(), 10)).filter((n: number) => !isNaN(n))
          : undefined;
      }

      const result = await PdfEditingService.addPageNumbers(
        buffer,
        { position, format, startNumber, fontSize, colorHex, margin, pages },
        originalName
      );

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Numbered)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${baseName}_numbered.pdf`,
        description: `Added page numbers to ${result.numberedPages.length} page(s)`,
      });

      res.status(200).json({
        message: "Page numbers added successfully",
        document: savedDoc,
        totalPages: result.totalPages,
        numberedPages: result.numberedPages,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 22. POST /api/pdf/watermark
   */
  public static async watermark(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const type = (req.body?.type || "text") as "text" | "image";
      const text = req.body?.text;
      const fontSize = req.body?.fontSize ? parseInt(req.body.fontSize, 10) : undefined;
      const fontColorHex = req.body?.fontColorHex;
      const opacity = req.body?.opacity !== undefined ? parseFloat(req.body.opacity) : undefined;
      const rotationDegrees = req.body?.rotationDegrees !== undefined ? parseInt(req.body.rotationDegrees, 10) : undefined;
      const position = req.body?.position;

      let imageBuffer: Buffer | undefined;
      let imageMimeType: string | undefined;

      // In case of image watermark via secondary uploaded file or base64
      if (req.body?.imageBase64) {
        imageBuffer = Buffer.from(req.body.imageBase64.replace(/^data:image\/\w+;base64,/, ""), "base64");
        imageMimeType = req.body.imageBase64.includes("png") ? "image/png" : "image/jpeg";
      }

      let pages: number[] | undefined;
      if (req.body?.pages) {
        pages = Array.isArray(req.body.pages)
          ? req.body.pages.map((p: any) => parseInt(p, 10))
          : typeof req.body.pages === "string"
          ? req.body.pages.split(",").map((s: string) => parseInt(s.trim(), 10)).filter((n: number) => !isNaN(n))
          : undefined;
      }

      const result = await PdfEditingService.addWatermark(
        buffer,
        { type, text, imageBuffer, imageMimeType, fontSize, fontColorHex, opacity, rotationDegrees, position, pages },
        originalName
      );

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Watermarked)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${baseName}_watermarked.pdf`,
        description: `Applied ${type} watermark across ${result.watermarkedPages.length} page(s)`,
      });

      res.status(200).json({
        message: "Watermark applied successfully",
        document: savedDoc,
        totalPages: result.totalPages,
        watermarkedPages: result.watermarkedPages,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 23. POST /api/pdf/crop
   */
  public static async crop(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let cropBox: { x: number; y: number; width: number; height: number } | undefined;
      let margins: { top?: number; bottom?: number; left?: number; right?: number } | undefined;

      if (req.body?.cropBox) {
        cropBox = typeof req.body.cropBox === "string" ? JSON.parse(req.body.cropBox) : req.body.cropBox;
      } else if (req.body?.margins) {
        margins = typeof req.body.margins === "string" ? JSON.parse(req.body.margins) : req.body.margins;
      }

      let pages: number[] | undefined;
      if (req.body?.pages) {
        pages = Array.isArray(req.body.pages)
          ? req.body.pages.map((p: any) => parseInt(p, 10))
          : typeof req.body.pages === "string"
          ? req.body.pages.split(",").map((s: string) => parseInt(s.trim(), 10)).filter((n: number) => !isNaN(n))
          : undefined;
      }

      const result = await PdfEditingService.cropPdf(buffer, { cropBox, margins, pages }, originalName);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Cropped)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${baseName}_cropped.pdf`,
        description: `Cropped ${result.croppedPages.length} page(s)`,
      });

      res.status(200).json({
        message: "PDF cropped successfully",
        document: savedDoc,
        totalPages: result.totalPages,
        croppedPages: result.croppedPages,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 24. POST /api/pdf/edit
   */
  public static async edit(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let overlays = req.body?.overlays;
      if (typeof overlays === "string") {
        try {
          overlays = JSON.parse(overlays);
        } catch {
          throw new AppError(400, "BadRequest", "Invalid overlays JSON format.");
        }
      }

      const result = await PdfEditingService.editPdf(buffer, { overlays }, originalName);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Edited)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${baseName}_edited.pdf`,
        description: `Applied ${result.overlaysApplied} vector overlay(s) & annotation(s)`,
      });

      res.status(200).json({
        message: "PDF edited successfully",
        document: savedDoc,
        totalPages: result.totalPages,
        overlaysApplied: result.overlaysApplied,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 25. POST /api/pdf/forms/inspect
   */
  public static async inspectForm(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const result = await PdfEditingService.inspectFormFields(buffer, originalName);

      res.status(200).json({
        message: "PDF form fields inspected successfully",
        totalFields: result.totalFields,
        fields: result.fields,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 26. POST /api/pdf/fill-form
   */
  public static async fillForm(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let fields = req.body?.fields;
      if (typeof fields === "string") {
        try {
          fields = JSON.parse(fields);
        } catch {
          throw new AppError(400, "BadRequest", "Invalid fields JSON format.");
        }
      }

      const flatten = req.body?.flatten === true || req.body?.flatten === "true";

      const result = await PdfEditingService.fillPdfForm(buffer, { fields: fields || {}, flatten }, originalName);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Filled Form)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.pdfBuffer, {
        title,
        originalName: `${baseName}_filled.pdf`,
        description: `Filled ${result.fieldsModified} form field(s)${result.isFlattened ? " (flattened)" : ""}`,
      });

      res.status(200).json({
        message: "PDF form filled successfully",
        document: savedDoc,
        totalPages: result.totalPages,
        fieldsModified: result.fieldsModified,
        isFlattened: result.isFlattened,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 27. POST /api/pdf/protect
   */
  public static async protect(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const userPassword = req.body?.userPassword || req.body?.password;
      if (!userPassword) {
        throw new AppError(400, "BadRequest", "User password is required.");
      }

      const options = {
        userPassword,
        ownerPassword: req.body?.ownerPassword,
        allowPrinting: req.body?.allowPrinting !== "false" && req.body?.allowPrinting !== false,
        allowCopying: req.body?.allowCopying !== "false" && req.body?.allowCopying !== false,
        allowModifying: req.body?.allowModifying !== "false" && req.body?.allowModifying !== false,
        allowAnnotating: req.body?.allowAnnotating !== "false" && req.body?.allowAnnotating !== false,
        algorithm: req.body?.algorithm === "RC4" ? ("RC4" as const) : ("AES-256" as const),
      };

      const result = await PdfSecurityService.protectPdf(buffer, options);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Protected)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.buffer, {
        title,
        originalName: `${baseName}_protected.pdf`,
        description: `Protected with ${result.algorithm} encryption`,
      });

      res.status(200).json({
        message: "PDF protected successfully",
        document: savedDoc,
        isEncrypted: result.isEncrypted,
        algorithm: result.algorithm,
        pageCount: result.pageCount,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 28. POST /api/pdf/unlock
   */
  public static async unlock(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const password = req.body?.password;
      if (!password) {
        throw new AppError(400, "BadRequest", "Password is required to unlock this document.");
      }

      const result = await PdfSecurityService.unlockPdf(buffer, { password });

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Unlocked)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.buffer, {
        title,
        originalName: `${baseName}_unlocked.pdf`,
        description: `Unlocked decrypted document (${result.pageCount} pages)`,
      });

      res.status(200).json({
        message: "PDF unlocked successfully",
        document: savedDoc,
        isEncrypted: result.isEncrypted,
        pageCount: result.pageCount,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 29. POST /api/pdf/sign
   */
  public static async sign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      const type: "visual" | "digital" = req.body?.type === "digital" ? "digital" : "visual";
      let signatureImageBuffer: Buffer | undefined;

      if (req.body?.signatureBase64) {
        const cleanBase64 = req.body.signatureBase64.replace(/^data:image\/\w+;base64,/, "");
        signatureImageBuffer = Buffer.from(cleanBase64, "base64");
      }

      let certificateBuffer: Buffer | undefined;
      if (req.body?.certificateBase64) {
        const cleanBase64 = req.body.certificateBase64.replace(/^data:[^;]+;base64,/, "");
        certificateBuffer = Buffer.from(cleanBase64, "base64");
      }

      const options = {
        type,
        signatureImageBuffer,
        page: req.body?.page ? parseInt(req.body.page, 10) : 1,
        x: req.body?.x ? parseFloat(req.body.x) : 50,
        y: req.body?.y ? parseFloat(req.body.y) : 50,
        width: req.body?.width ? parseFloat(req.body.width) : 150,
        height: req.body?.height ? parseFloat(req.body.height) : 60,
        rotation: req.body?.rotation ? parseFloat(req.body.rotation) : 0,
        certificateBuffer,
        certificatePassword: req.body?.certificatePassword,
        signerName: req.body?.signerName,
        reason: req.body?.reason,
        location: req.body?.location,
      };

      const result = await PdfSecurityService.signPdf(buffer, options);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Signed)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.buffer, {
        title,
        originalName: `${baseName}_signed.pdf`,
        description: `${result.type === "digital" ? "Cryptographically signed" : "Electronically signed"} document`,
      });

      res.status(200).json({
        message: "PDF signed successfully",
        document: savedDoc,
        type: result.type,
        pageCount: result.pageCount,
        signatureDetails: result.signatureDetails,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 30. POST /api/pdf/redact
   */
  public static async redact(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");
      const { buffer, originalName } = await PdfController.getSourceBuffer(req);

      let regions = req.body?.regions;
      if (typeof regions === "string") {
        try {
          regions = JSON.parse(regions);
        } catch {
          throw new AppError(400, "BadRequest", "Invalid regions JSON format.");
        }
      }

      const options = {
        searchQuery: req.body?.searchQuery,
        regions: Array.isArray(regions) ? regions : undefined,
        sanitizeMetadata: req.body?.sanitizeMetadata !== "false" && req.body?.sanitizeMetadata !== false,
      };

      const result = await PdfSecurityService.redactPdf(buffer, options);

      const baseName = originalName.replace(/\.pdf$/i, "");
      const title = req.body?.title || `${baseName} (Redacted)`;
      const savedDoc = await DocumentService.saveBufferAsDocument(req.user.id, result.buffer, {
        title,
        originalName: `${baseName}_redacted.pdf`,
        description: `Permanently sanitized ${result.redactedOccurrences} redaction region(s)`,
      });

      res.status(200).json({
        message: "PDF redacted and sanitized successfully",
        document: savedDoc,
        pageCount: result.pageCount,
        redactedOccurrences: result.redactedOccurrences,
        metadataSanitized: result.metadataSanitized,
      });
    } catch (err) {
      next(err);
    } finally {
      await PdfController.cleanupFiles(req.file);
    }
  }

  /**
   * 31. POST /api/pdf/compare
   */
  public static async compare(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) throw new AppError(401, "Unauthorized", "User is not authenticated");

      let bufferA: Buffer;
      let bufferB: Buffer;

      const files = req.files as { [fieldname: string]: Express.Multer.File[] } | Express.Multer.File[] | undefined;

      if (req.body?.documentIdA && req.body?.documentIdB) {
        const [docA, docB] = await Promise.all([
          DocumentService.getDocumentBuffer(req.body.documentIdA, req.user.id),
          DocumentService.getDocumentBuffer(req.body.documentIdB, req.user.id),
        ]);
        bufferA = docA.buffer;
        bufferB = docB.buffer;
      } else if (Array.isArray(files) && files.length >= 2) {
        bufferA = await fs.promises.readFile(files[0].path);
        bufferB = await fs.promises.readFile(files[1].path);
      } else if (files && typeof files === "object" && "fileA" in files && "fileB" in files) {
        bufferA = await fs.promises.readFile(files.fileA[0].path);
        bufferB = await fs.promises.readFile(files.fileB[0].path);
      } else {
        throw new AppError(
          400,
          "BadRequest",
          "Two PDF documents are required for comparison (fileA and fileB or documentIdA and documentIdB)."
        );
      }

      const result = await PdfSecurityService.comparePdfs(bufferA, bufferB);

      res.status(200).json({
        message: "PDF comparison completed successfully",
        comparison: result,
      });
    } catch (err) {
      next(err);
    } finally {
      if (req.file) await PdfController.cleanupFiles(req.file);
      if (req.files) {
        if (Array.isArray(req.files)) {
          await PdfController.cleanupFiles(req.files);
        } else {
          for (const key of Object.keys(req.files)) {
            await PdfController.cleanupFiles(req.files[key]);
          }
        }
      }
    }
  }
}
