import { Router } from "express";
import { authenticateToken } from "../middlewares/auth.middleware";
import { requireCloudAccess } from "../middlewares/subscription.middleware";
import { pdfUpload, documentUpload } from "../middlewares/upload.middleware";
import { PdfController } from "../controllers/pdf.controller";
import { PdfAiController } from "../controllers/pdf-ai.controller";
import {
  DocumentOperationLogService,
  DocumentOperationType,
} from "../services/document-operation-log.service";

export const pdfRouter = Router();

function mapPdfPathToOp(path: string): DocumentOperationType {
  if (path.includes("merge")) return "PDF_MERGE";
  if (path.includes("split") || path.includes("remove-pages") || path.includes("extract-pages") || path.includes("organize")) return "PDF_SPLIT";
  if (path.includes("compress")) return "PDF_COMPRESS";
  if (path.includes("scan")) return "PDF_SCAN";
  if (path.includes("hwp")) return "HWP_TO_PDF";
  if (path.includes("word-to-pdf") || path.includes("docx-to-pdf")) return "WORD_TO_PDF";
  if (path.includes("pdf-to-word") || path.includes("to-docx")) return "PDF_TO_WORD";
  if (path.includes("translate")) return "PDF_TRANSLATE";
  if (path.includes("ocr")) return "PDF_OCR";
  if (path.includes("edit") || path.includes("watermark") || path.includes("redact") || path.includes("sign")) return "PDF_EDIT";
  return "OTHER";
}

// All PDF processing routes require authentication and active cloud subscription access
pdfRouter.use(authenticateToken);
pdfRouter.use(requireCloudAccess);
pdfRouter.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    if (req.method === "POST") {
      void DocumentOperationLogService.record({
        userId: req.user?.id,
        operationType: mapPdfPathToOp(req.path.toLowerCase()),
        status: res.statusCode < 400 ? "SUCCESS" : "FAILED",
        durationMs: Date.now() - start,
        errorCode: res.statusCode >= 400 ? `HTTP_${res.statusCode}` : null,
      });
    }
  });
  next();
});

// 1. POST /api/pdf/merge - Merge multiple uploaded PDFs or cloud document IDs
pdfRouter.post(
  "/merge",
  pdfUpload.array("files", 20),
  PdfController.merge
);

// 2. POST /api/pdf/split - Split a PDF by single pages, custom ranges, or selections
pdfRouter.post(
  "/split",
  pdfUpload.single("file"),
  PdfController.split
);

// 3. POST /api/pdf/remove-pages - Permanently remove designated pages
pdfRouter.post(
  "/remove-pages",
  pdfUpload.single("file"),
  PdfController.removePages
);

// 4. POST /api/pdf/extract-pages - Extract selected pages into a new PDF
pdfRouter.post(
  "/extract-pages",
  pdfUpload.single("file"),
  PdfController.extractPages
);

// 5. POST /api/pdf/organize - Visually reorder, rotate, duplicate, or delete pages
pdfRouter.post(
  "/organize",
  pdfUpload.single("file"),
  PdfController.organize
);

// 6. POST /api/pdf/scan-to-pdf - Convert scanned/captured images to multi-page PDF
pdfRouter.post(
  "/scan-to-pdf",
  documentUpload.array("images", 50),
  PdfController.scanToPdf
);

// 7. POST /api/pdf/compress - Compress PDF with low, medium, or high presets
pdfRouter.post(
  "/compress",
  pdfUpload.single("file"),
  PdfController.compress
);

// 8. POST /api/pdf/repair - Repair damaged or corrupt PDF documents
pdfRouter.post(
  "/repair",
  pdfUpload.single("file"),
  PdfController.repair
);

// 9. POST /api/pdf/ocr - Extract text and generate searchable PDF via OCR
pdfRouter.post(
  "/ocr",
  pdfUpload.single("file"),
  PdfController.ocr
);

// 10. POST /api/pdf/jpg-to-pdf - Convert single/multiple JPG/PNG images to PDF
pdfRouter.post(
  "/jpg-to-pdf",
  documentUpload.array("images", 50),
  PdfController.jpgToPdf
);

// 11. POST /api/pdf/word-to-pdf - Convert DOC/DOCX Word documents to PDF
pdfRouter.post(
  "/word-to-pdf",
  documentUpload.single("file"),
  PdfController.wordToPdf
);

// 12. POST /api/pdf/powerpoint-to-pdf - Convert PPT/PPTX presentation slides to PDF
pdfRouter.post(
  "/powerpoint-to-pdf",
  documentUpload.single("file"),
  PdfController.powerpointToPdf
);

// 13. POST /api/pdf/excel-to-pdf - Convert XLS/XLSX worksheets to PDF
pdfRouter.post(
  "/excel-to-pdf",
  documentUpload.single("file"),
  PdfController.excelToPdf
);

// 14. POST /api/pdf/html-to-pdf - Convert HTML content or files to PDF
pdfRouter.post(
  "/html-to-pdf",
  documentUpload.single("file"),
  PdfController.htmlToPdf
);

// 15. POST /api/pdf/pdf-to-jpg - Convert PDF pages to JPG/PNG images or ZIP
pdfRouter.post(
  "/pdf-to-jpg",
  pdfUpload.single("file"),
  PdfController.pdfToJpg
);

// 16. POST /api/pdf/pdf-to-word - Convert PDF to editable Word DOCX
pdfRouter.post(
  "/pdf-to-word",
  pdfUpload.single("file"),
  PdfController.pdfToWord
);

// 17. POST /api/pdf/pdf-to-powerpoint - Convert PDF to editable PowerPoint PPTX
pdfRouter.post(
  "/pdf-to-powerpoint",
  pdfUpload.single("file"),
  PdfController.pdfToPowerpoint
);

// 18. POST /api/pdf/pdf-to-excel - Extract structured tables to Excel XLSX
pdfRouter.post(
  "/pdf-to-excel",
  pdfUpload.single("file"),
  PdfController.pdfToExcel
);

// 19. POST /api/pdf/pdf-to-pdfa - Convert PDF to ISO archival PDF/A standard
pdfRouter.post(
  "/pdf-to-pdfa",
  pdfUpload.single("file"),
  PdfController.pdfToPdfA
);

// 20. POST /api/pdf/rotate - Rotate designated or all pages by 90, 180, 270 deg
pdfRouter.post(
  "/rotate",
  pdfUpload.single("file"),
  PdfController.rotate
);

// 21. POST /api/pdf/page-numbers - Add customizable pagination to PDF
pdfRouter.post(
  "/page-numbers",
  pdfUpload.single("file"),
  PdfController.pageNumbers
);

// 22. POST /api/pdf/watermark - Stamp text or image watermark onto PDF
pdfRouter.post(
  "/watermark",
  pdfUpload.single("file"),
  PdfController.watermark
);

// 23. POST /api/pdf/crop - Crop page area and adjust CropBox
pdfRouter.post(
  "/crop",
  pdfUpload.single("file"),
  PdfController.crop
);

// 24. POST /api/pdf/edit - Apply vector overlays, shapes, text, drawings
pdfRouter.post(
  "/edit",
  pdfUpload.single("file"),
  PdfController.edit
);

// 25. POST /api/pdf/forms/inspect - Inspect interactive form fields
pdfRouter.post(
  "/forms/inspect",
  pdfUpload.single("file"),
  PdfController.inspectForm
);

// 26. POST /api/pdf/fill-form - Populate form fields and optional flatten
pdfRouter.post(
  "/fill-form",
  pdfUpload.single("file"),
  PdfController.fillForm
);

// 27. POST /api/pdf/protect - Password-protect PDF with AES-256 encryption & permission flags
pdfRouter.post(
  "/protect",
  pdfUpload.single("file"),
  PdfController.protect
);

// 28. POST /api/pdf/unlock - Authenticate password and decrypt protected PDF
pdfRouter.post(
  "/unlock",
  pdfUpload.single("file"),
  PdfController.unlock
);

// 29. POST /api/pdf/sign - Visual e-signature overlay or cryptographic digital signature
pdfRouter.post(
  "/sign",
  pdfUpload.single("file"),
  PdfController.sign
);

// 30. POST /api/pdf/redact - True content redaction and metadata sanitization
pdfRouter.post(
  "/redact",
  pdfUpload.single("file"),
  PdfController.redact
);

// 31. POST /api/pdf/compare - Compare text and structure across two PDFs
pdfRouter.post(
  "/compare",
  pdfUpload.fields([
    { name: "fileA", maxCount: 1 },
    { name: "fileB", maxCount: 1 },
    { name: "files", maxCount: 2 },
  ]),
  PdfController.compare
);

// ==========================================
// Phase 6: AI-Powered PDF Intelligence Routes
// ==========================================

// 32. POST /api/pdf/ai/summarize - Multi-mode AI PDF summarization
pdfRouter.post(
  "/ai/summarize",
  pdfUpload.single("file"),
  PdfAiController.summarize
);

// 33. POST /api/pdf/ai/translate - Multilingual PDF document translation
pdfRouter.post(
  "/ai/translate",
  pdfUpload.single("file"),
  PdfAiController.translate
);

// 34. POST /api/pdf/ai/markdown - Layout-aware PDF to Markdown conversion
pdfRouter.post(
  "/ai/markdown",
  pdfUpload.single("file"),
  PdfAiController.markdown
);

// 35. GET /api/pdf/ai/history - User AI document history & previews
pdfRouter.get(
  "/ai/history",
  PdfAiController.listHistory
);

// 36. GET /api/pdf/ai/jobs/:jobId - Track background AI job status
pdfRouter.get(
  "/ai/jobs/:jobId",
  PdfAiController.getJob
);

// 37. DELETE /api/pdf/ai/history/:id - Permanently delete an AI history record
pdfRouter.delete(
  "/ai/history/:id",
  PdfAiController.deleteHistory
);

// 38. POST /api/pdf/ai/questions - AI Grounded Question Generator (Tool 72)
pdfRouter.post(
  "/ai/questions",
  pdfUpload.single("file"),
  PdfAiController.generateQuestions
);
