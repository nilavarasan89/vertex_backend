import { PDFDocument, degrees, PageSizes } from "pdf-lib";
import { AppError } from "../errors/app-error";

export interface MergeResult {
  mergedBytes: Uint8Array;
  totalPages: number;
}

export interface SplitResult {
  documents: {
    bytes: Uint8Array;
    name: string;
    pageCount: number;
  }[];
  totalDocuments: number;
}

export interface OrganizePageSpec {
  pageIndex: number; // 0-based index from original document
  rotation?: number; // 0, 90, 180, 270
}

export class PdfService {
  /**
   * Helper to load and validate a PDF buffer with descriptive errors.
   */
  public static async loadPdf(
    buffer: Buffer,
    originalName: string = "document.pdf"
  ): Promise<PDFDocument> {
    if (!buffer || buffer.length === 0) {
      throw new AppError(
        400,
        "BadRequest",
        `File "${originalName}" is empty or zero bytes.`
      );
    }

    try {
      return await PDFDocument.load(buffer, { ignoreEncryption: false });
    } catch (err: any) {
      const msg = err?.message || "";
      if (
        msg.toLowerCase().includes("encrypted") ||
        msg.toLowerCase().includes("password")
      ) {
        throw new AppError(
          400,
          "BadRequest",
          `File "${originalName}" is password-protected or encrypted. Please remove encryption before processing.`
        );
      }
      throw new AppError(
        400,
        "BadRequest",
        `File "${originalName}" could not be parsed. The file may be corrupted or not a valid PDF.`
      );
    }
  }

  /**
   * 1. MERGE PDF
   * Merges multiple PDF buffers in the specified order.
   */
  public static async mergePdfBuffers(
    buffers: { buffer: Buffer; originalName: string }[]
  ): Promise<MergeResult> {
    if (!buffers || buffers.length < 2) {
      throw new AppError(
        400,
        "BadRequest",
        "At least 2 PDF files are required for merging."
      );
    }

    const mergedPdf = await PDFDocument.create();
    let totalPages = 0;

    for (let i = 0; i < buffers.length; i++) {
      const { buffer, originalName } = buffers[i];
      const sourceDoc = await this.loadPdf(buffer, originalName);
      const pageCount = sourceDoc.getPageCount();

      if (pageCount === 0) {
        throw new AppError(
          400,
          "BadRequest",
          `File "${originalName}" contains 0 pages and cannot be merged.`
        );
      }

      const pageIndices = sourceDoc.getPageIndices();
      const copiedPages = await mergedPdf.copyPages(sourceDoc, pageIndices);
      for (const page of copiedPages) {
        mergedPdf.addPage(page);
      }

      totalPages += pageCount;
    }

    const mergedBytes = await mergedPdf.save();
    return {
      mergedBytes,
      totalPages,
    };
  }

  /**
   * 2. SPLIT PDF
   * Splits a PDF buffer into multiple PDF documents by every page or by custom ranges (e.g. "1-2, 3-5").
   */
  public static async splitPdfBuffer(
    buffer: Buffer,
    originalName: string,
    options: {
      mode?: "every_page" | "ranges" | "selected_pages";
      ranges?: string; // e.g. "1-2, 3-5"
      pages?: number[]; // 1-based page numbers
    }
  ): Promise<SplitResult> {
    const sourceDoc = await this.loadPdf(buffer, originalName);
    const totalPages = sourceDoc.getPageCount();

    if (totalPages === 0) {
      throw new AppError(400, "BadRequest", "PDF document has no pages to split.");
    }

    const mode = options.mode || (options.ranges ? "ranges" : "every_page");
    const baseName = originalName.replace(/\.pdf$/i, "");
    const results: { bytes: Uint8Array; name: string; pageCount: number }[] = [];

    if (mode === "every_page") {
      // Split each individual page into its own PDF
      for (let i = 0; i < totalPages; i++) {
        const singleDoc = await PDFDocument.create();
        const [copiedPage] = await singleDoc.copyPages(sourceDoc, [i]);
        singleDoc.addPage(copiedPage);

        const bytes = await singleDoc.save();
        results.push({
          bytes,
          name: `${baseName}_page_${i + 1}.pdf`,
          pageCount: 1,
        });
      }
    } else if (mode === "ranges" && options.ranges) {
      // Parse ranges like "1-2, 3-5, 6"
      const rangeParts = options.ranges.split(",").map((p) => p.trim()).filter(Boolean);
      if (rangeParts.length === 0) {
        throw new AppError(400, "BadRequest", "Invalid or empty range specification.");
      }

      let partIndex = 1;
      for (const part of rangeParts) {
        let startPage: number;
        let endPage: number;

        if (part.includes("-")) {
          const [s, e] = part.split("-").map((v) => parseInt(v.trim(), 10));
          if (isNaN(s) || isNaN(e) || s < 1 || e < s || s > totalPages) {
            throw new AppError(
              400,
              "BadRequest",
              `Invalid range "${part}". Pages must be between 1 and ${totalPages}.`
            );
          }
          startPage = s;
          endPage = Math.min(e, totalPages);
        } else {
          const p = parseInt(part, 10);
          if (isNaN(p) || p < 1 || p > totalPages) {
            throw new AppError(
              400,
              "BadRequest",
              `Invalid page number "${part}". Must be between 1 and ${totalPages}.`
            );
          }
          startPage = p;
          endPage = p;
        }

        const rangeDoc = await PDFDocument.create();
        const indices: number[] = [];
        for (let pageNum = startPage; pageNum <= endPage; pageNum++) {
          indices.push(pageNum - 1);
        }

        const copiedPages = await rangeDoc.copyPages(sourceDoc, indices);
        for (const page of copiedPages) {
          rangeDoc.addPage(page);
        }

        const bytes = await rangeDoc.save();
        results.push({
          bytes,
          name: `${baseName}_part_${partIndex}_pages_${startPage}-${endPage}.pdf`,
          pageCount: indices.length,
        });
        partIndex++;
      }
    } else if (options.pages && options.pages.length > 0) {
      // Selected specific pages into individual documents or single separate doc
      for (const p of options.pages) {
        if (p < 1 || p > totalPages) {
          throw new AppError(
            400,
            "BadRequest",
            `Page ${p} is out of bounds (1 to ${totalPages}).`
          );
        }
        const singleDoc = await PDFDocument.create();
        const [copiedPage] = await singleDoc.copyPages(sourceDoc, [p - 1]);
        singleDoc.addPage(copiedPage);

        const bytes = await singleDoc.save();
        results.push({
          bytes,
          name: `${baseName}_page_${p}.pdf`,
          pageCount: 1,
        });
      }
    } else {
      throw new AppError(400, "BadRequest", "Invalid split configuration provided.");
    }

    return {
      documents: results,
      totalDocuments: results.length,
    };
  }

  /**
   * 3. REMOVE PAGES
   * Permanently deletes selected 1-based page numbers from the output PDF.
   */
  public static async removePagesFromPdf(
    buffer: Buffer,
    originalName: string,
    pagesToRemove: number[]
  ): Promise<{ bytes: Uint8Array; totalPages: number }> {
    if (!pagesToRemove || pagesToRemove.length === 0) {
      throw new AppError(400, "BadRequest", "No pages specified for removal.");
    }

    const sourceDoc = await this.loadPdf(buffer, originalName);
    const totalOriginalPages = sourceDoc.getPageCount();

    const removeSet = new Set(pagesToRemove);
    for (const p of removeSet) {
      if (p < 1 || p > totalOriginalPages) {
        throw new AppError(
          400,
          "BadRequest",
          `Page ${p} does not exist. Document has ${totalOriginalPages} pages.`
        );
      }
    }

    if (removeSet.size >= totalOriginalPages) {
      throw new AppError(
        400,
        "BadRequest",
        "Cannot remove all pages from a document. At least one page must remain."
      );
    }

    const keepIndices: number[] = [];
    for (let i = 0; i < totalOriginalPages; i++) {
      if (!removeSet.has(i + 1)) {
        keepIndices.push(i);
      }
    }

    const outDoc = await PDFDocument.create();
    const copiedPages = await outDoc.copyPages(sourceDoc, keepIndices);
    for (const page of copiedPages) {
      outDoc.addPage(page);
    }

    const bytes = await outDoc.save();
    return {
      bytes,
      totalPages: keepIndices.length,
    };
  }

  /**
   * 4. EXTRACT PAGES
   * Extracts specified 1-based pages and creates a new PDF document.
   */
  public static async extractPagesFromPdf(
    buffer: Buffer,
    originalName: string,
    pagesToExtract: number[]
  ): Promise<{ bytes: Uint8Array; totalPages: number }> {
    if (!pagesToExtract || pagesToExtract.length === 0) {
      throw new AppError(400, "BadRequest", "No pages selected for extraction.");
    }

    const sourceDoc = await this.loadPdf(buffer, originalName);
    const totalOriginalPages = sourceDoc.getPageCount();

    const extractIndices: number[] = [];
    for (const p of pagesToExtract) {
      if (p < 1 || p > totalOriginalPages) {
        throw new AppError(
          400,
          "BadRequest",
          `Page ${p} does not exist. Document has ${totalOriginalPages} pages.`
        );
      }
      extractIndices.push(p - 1);
    }

    const outDoc = await PDFDocument.create();
    const copiedPages = await outDoc.copyPages(sourceDoc, extractIndices);
    for (const page of copiedPages) {
      outDoc.addPage(page);
    }

    const bytes = await outDoc.save();
    return {
      bytes,
      totalPages: extractIndices.length,
    };
  }

  /**
   * 5. ORGANIZE PDF
   * Reorders, rotates, duplicates, or removes pages according to ordered specifications.
   */
  public static async organizePdfBuffer(
    buffer: Buffer,
    originalName: string,
    specs: OrganizePageSpec[]
  ): Promise<{ bytes: Uint8Array; totalPages: number }> {
    if (!specs || specs.length === 0) {
      throw new AppError(400, "BadRequest", "No page organization plan provided.");
    }

    const sourceDoc = await this.loadPdf(buffer, originalName);
    const totalOriginalPages = sourceDoc.getPageCount();

    const outDoc = await PDFDocument.create();

    for (const spec of specs) {
      if (spec.pageIndex < 0 || spec.pageIndex >= totalOriginalPages) {
        throw new AppError(
          400,
          "BadRequest",
          `Page index ${spec.pageIndex + 1} is out of bounds.`
        );
      }

      const [copiedPage] = await outDoc.copyPages(sourceDoc, [spec.pageIndex]);

      if (spec.rotation !== undefined && spec.rotation !== 0) {
        const currentRotation = copiedPage.getRotation().angle;
        const targetRotation = (currentRotation + spec.rotation) % 360;
        copiedPage.setRotation(degrees(targetRotation));
      }

      outDoc.addPage(copiedPage);
    }

    const bytes = await outDoc.save();
    return {
      bytes,
      totalPages: specs.length,
    };
  }

  /**
   * 6. SCAN TO PDF (Images to PDF)
   * Converts a collection of images (JPEG, PNG) into a high-quality multi-page PDF document.
   */
  public static async imagesToPdfBuffer(
    images: { buffer: Buffer; mimeType: string; originalName?: string }[],
    options?: { pageSize?: "A4" | "FIT" }
  ): Promise<{ bytes: Uint8Array; totalPages: number }> {
    if (!images || images.length === 0) {
      throw new AppError(400, "BadRequest", "No images provided for PDF conversion.");
    }

    const pdfDoc = await PDFDocument.create();
    const pageSizeMode = options?.pageSize || "A4";

    for (let i = 0; i < images.length; i++) {
      const { buffer, mimeType, originalName } = images[i];
      let embeddedImage;

      try {
        if (
          mimeType === "image/png" ||
          (originalName && originalName.toLowerCase().endsWith(".png"))
        ) {
          embeddedImage = await pdfDoc.embedPng(buffer);
        } else {
          embeddedImage = await pdfDoc.embedJpg(buffer);
        }
      } catch (err: any) {
        // Fallback retry with PNG if JPG failed, or vice versa
        try {
          embeddedImage = await pdfDoc.embedPng(buffer);
        } catch {
          try {
            embeddedImage = await pdfDoc.embedJpg(buffer);
          } catch {
            throw new AppError(
              400,
              "BadRequest",
              `Image ${originalName || i + 1} could not be embedded. Supported formats: JPEG, PNG.`
            );
          }
        }
      }

      const imgWidth = embeddedImage.width;
      const imgHeight = embeddedImage.height;

      if (pageSizeMode === "FIT") {
        // Page dimensions match the image exactly
        const page = pdfDoc.addPage([imgWidth, imgHeight]);
        page.drawImage(embeddedImage, {
          x: 0,
          y: 0,
          width: imgWidth,
          height: imgHeight,
        });
      } else {
        // Standard A4 dimensions (595.28 x 841.89 points)
        const [a4Width, a4Height] = PageSizes.A4;
        const page = pdfDoc.addPage(PageSizes.A4);

        // Scale image to fit within A4 margins (leave 20pt margin)
        const maxWidth = a4Width - 40;
        const maxHeight = a4Height - 40;

        const scale = Math.min(maxWidth / imgWidth, maxHeight / imgHeight, 1);
        const renderWidth = imgWidth * scale;
        const renderHeight = imgHeight * scale;

        const posX = (a4Width - renderWidth) / 2;
        const posY = (a4Height - renderHeight) / 2;

        page.drawImage(embeddedImage, {
          x: posX,
          y: posY,
          width: renderWidth,
          height: renderHeight,
        });
      }
    }

    const bytes = await pdfDoc.save();
    return {
      bytes,
      totalPages: images.length,
    };
  }

  /**
   * Inspects a PDF buffer and returns its page count and basic details.
   */
  public static async inspectPdf(
    buffer: Buffer
  ): Promise<{ pageCount: number; isEncrypted: boolean }> {
    try {
      const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
      return {
        pageCount: doc.getPageCount(),
        isEncrypted: false,
      };
    } catch (err: any) {
      const msg = err?.message || "";
      if (
        msg.toLowerCase().includes("encrypted") ||
        msg.toLowerCase().includes("password")
      ) {
        return { pageCount: 0, isEncrypted: true };
      }
      throw new AppError(
        400,
        "BadRequest",
        "Failed to inspect PDF: file is corrupted or invalid."
      );
    }
  }
}
