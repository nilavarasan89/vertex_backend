import {
  PDFDocument,
  degrees,
  rgb,
  StandardFonts,
  PDFTextField,
  PDFCheckBox,
  PDFRadioGroup,
  PDFDropdown,
  PDFButton,
} from "pdf-lib";
import { AppError } from "../errors/app-error";

export interface RotateOptions {
  rotation: number; // 90, 180, 270 (or multiples of 90)
  pages?: number[]; // 1-based page numbers; if omitted, all pages
}

export interface PageNumberOptions {
  position?: "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
  format?: string; // e.g., "Page {n} of {total}", "{n}/{total}", "Page {n}", "{n}"
  startNumber?: number; // default: 1
  fontSize?: number; // default: 10
  colorHex?: string; // default: #666666
  margin?: number; // default: 24 points
  pages?: number[]; // 1-based page numbers; if omitted, all pages
}

export interface WatermarkOptions {
  type?: "text" | "image";
  text?: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
  fontSize?: number; // default: 42
  fontColorHex?: string; // default: #999999
  opacity?: number; // default: 0.3
  rotationDegrees?: number; // default: 45
  position?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
  pages?: number[]; // 1-based page numbers; if omitted, all pages
}

export interface CropOptions {
  cropBox?: { x: number; y: number; width: number; height: number };
  margins?: { top?: number; bottom?: number; left?: number; right?: number };
  pages?: number[]; // 1-based page numbers; if omitted, all pages
}

export interface OverlayElement {
  type: "text" | "rectangle" | "line" | "highlight" | "drawing" | "image";
  page: number; // 1-based
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  fontSize?: number;
  colorHex?: string;
  opacity?: number;
  strokeWidth?: number;
  points?: Array<{ x: number; y: number }>;
  imageBase64?: string;
}

export interface EditPdfOptions {
  overlays: OverlayElement[];
}

export interface FormFieldInfo {
  name: string;
  type: "text" | "checkbox" | "radio" | "dropdown" | "button" | "unknown";
  value: string | boolean;
  isRequired: boolean;
  isReadOnly: boolean;
  options?: string[];
}

export interface FillFormOptions {
  fields: Record<string, string | boolean>;
  flatten?: boolean;
}

export class PdfEditingService {
  /**
   * Helper to load and validate PDF buffer
   */
  public static async loadPdf(buffer: Buffer, originalName = "document.pdf"): Promise<PDFDocument> {
    if (!buffer || buffer.length === 0) {
      throw new AppError(400, "BadRequest", `File "${originalName}" is empty or zero bytes.`);
    }

    try {
      return await PDFDocument.load(buffer, { ignoreEncryption: false });
    } catch (err: any) {
      const msg = err?.message || "";
      if (msg.toLowerCase().includes("encrypted") || msg.toLowerCase().includes("password")) {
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
   * Helper to parse color hex to pdf-lib rgb
   */
  private static parseHexColor(hex = "#000000"): ReturnType<typeof rgb> {
    const cleanHex = hex.replace("#", "").trim();
    if (cleanHex.length === 6) {
      const r = parseInt(cleanHex.substring(0, 2), 16) / 255;
      const g = parseInt(cleanHex.substring(2, 4), 16) / 255;
      const b = parseInt(cleanHex.substring(4, 6), 16) / 255;
      return rgb(isNaN(r) ? 0 : r, isNaN(g) ? 0 : g, isNaN(b) ? 0 : b);
    }
    return rgb(0.2, 0.2, 0.2);
  }

  /**
   * 1. ROTATE PDF
   * Rotates designated or all pages by 90, 180, or 270 degrees.
   */
  public static async rotatePdf(
    buffer: Buffer,
    options: RotateOptions,
    originalName = "document.pdf"
  ): Promise<{ pdfBuffer: Buffer; totalPages: number; rotatedPages: number[] }> {
    const doc = await this.loadPdf(buffer, originalName);
    const totalPages = doc.getPageCount();

    if (options.rotation % 90 !== 0) {
      throw new AppError(400, "BadRequest", "Rotation angle must be a multiple of 90 degrees (e.g. 90, 180, 270).");
    }

    const targetPages = options.pages && options.pages.length > 0
      ? options.pages
      : Array.from({ length: totalPages }, (_, i) => i + 1);

    const rotatedPages: number[] = [];

    for (const pageNum of targetPages) {
      if (pageNum < 1 || pageNum > totalPages) {
        throw new AppError(400, "BadRequest", `Page ${pageNum} does not exist. Document has ${totalPages} pages.`);
      }
      const page = doc.getPage(pageNum - 1);
      const currentRotation = page.getRotation().angle;
      const newRotation = (currentRotation + options.rotation) % 360;
      page.setRotation(degrees(newRotation));
      rotatedPages.push(pageNum);
    }

    const savedBytes = await doc.save();
    return {
      pdfBuffer: Buffer.from(savedBytes),
      totalPages,
      rotatedPages,
    };
  }

  /**
   * 2. ADD PAGE NUMBERS
   * Adds customizable pagination to designated or all pages.
   */
  public static async addPageNumbers(
    buffer: Buffer,
    options: PageNumberOptions = {},
    originalName = "document.pdf"
  ): Promise<{ pdfBuffer: Buffer; totalPages: number; numberedPages: number[] }> {
    const doc = await this.loadPdf(buffer, originalName);
    const totalPages = doc.getPageCount();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const position = options.position || "bottom-center";
    const format = options.format || "Page {n} of {total}";
    const startNumber = options.startNumber !== undefined ? options.startNumber : 1;
    const fontSize = options.fontSize || 10;
    const color = this.parseHexColor(options.colorHex || "#555555");
    const margin = options.margin !== undefined ? options.margin : 24;

    const targetPages = options.pages && options.pages.length > 0
      ? options.pages
      : Array.from({ length: totalPages }, (_, i) => i + 1);

    const numberedPages: number[] = [];

    for (let i = 0; i < targetPages.length; i++) {
      const pageNum = targetPages[i];
      if (pageNum < 1 || pageNum > totalPages) {
        throw new AppError(400, "BadRequest", `Page ${pageNum} does not exist. Document has ${totalPages} pages.`);
      }

      const page = doc.getPage(pageNum - 1);
      const { width, height } = page.getSize();
      const pageNumberValue = startNumber + i;

      const text = format
        .replace(/{n}/g, pageNumberValue.toString())
        .replace(/{total}/g, totalPages.toString());

      const textWidth = font.widthOfTextAtSize(text, fontSize);
      const textHeight = font.heightAtSize(fontSize);

      let x = (width - textWidth) / 2;
      let y = margin;

      if (position.includes("left")) {
        x = margin;
      } else if (position.includes("right")) {
        x = width - margin - textWidth;
      }

      if (position.startsWith("top")) {
        y = height - margin - textHeight;
      }

      page.drawText(text, {
        x,
        y,
        size: fontSize,
        font,
        color,
      });

      numberedPages.push(pageNum);
    }

    const savedBytes = await doc.save();
    return {
      pdfBuffer: Buffer.from(savedBytes),
      totalPages,
      numberedPages,
    };
  }

  /**
   * 3. ADD WATERMARK
   * Adds text or image watermark with custom styling, opacity, and rotation.
   */
  public static async addWatermark(
    buffer: Buffer,
    options: WatermarkOptions,
    originalName = "document.pdf"
  ): Promise<{ pdfBuffer: Buffer; totalPages: number; watermarkedPages: number[] }> {
    const doc = await this.loadPdf(buffer, originalName);
    const totalPages = doc.getPageCount();

    const type = options.type || "text";
    const opacity = options.opacity !== undefined ? Math.max(0.05, Math.min(1.0, options.opacity)) : 0.3;
    const rotation = options.rotationDegrees !== undefined ? options.rotationDegrees : 45;
    const targetPages = options.pages && options.pages.length > 0
      ? options.pages
      : Array.from({ length: totalPages }, (_, i) => i + 1);

    const watermarkedPages: number[] = [];

    if (type === "image") {
      if (!options.imageBuffer || options.imageBuffer.length === 0) {
        throw new AppError(400, "BadRequest", "Image watermark requires a valid image file.");
      }

      let embeddedImage;
      try {
        if (options.imageMimeType === "image/png") {
          embeddedImage = await doc.embedPng(options.imageBuffer);
        } else {
          embeddedImage = await doc.embedJpg(options.imageBuffer);
        }
      } catch {
        try {
          embeddedImage = await doc.embedPng(options.imageBuffer);
        } catch {
          throw new AppError(400, "BadRequest", "Unsupported image watermark format. Please supply PNG or JPEG.");
        }
      }

      for (const pageNum of targetPages) {
        if (pageNum < 1 || pageNum > totalPages) continue;
        const page = doc.getPage(pageNum - 1);
        const { width, height } = page.getSize();

        // Scale watermark image to at most 50% of page dimension
        const maxW = width * 0.5;
        const maxH = height * 0.5;
        const scale = Math.min(maxW / embeddedImage.width, maxH / embeddedImage.height, 1);
        const imgW = embeddedImage.width * scale;
        const imgH = embeddedImage.height * scale;

        const x = (width - imgW) / 2;
        const y = (height - imgH) / 2;

        page.drawImage(embeddedImage, {
          x,
          y,
          width: imgW,
          height: imgH,
          opacity,
          rotate: degrees(rotation),
        });
        watermarkedPages.push(pageNum);
      }
    } else {
      const text = options.text || "CONFIDENTIAL";
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      const fontSize = options.fontSize || 42;
      const color = this.parseHexColor(options.fontColorHex || "#888888");

      for (const pageNum of targetPages) {
        if (pageNum < 1 || pageNum > totalPages) continue;
        const page = doc.getPage(pageNum - 1);
        const { width, height } = page.getSize();

        const textWidth = font.widthOfTextAtSize(text, fontSize);
        const textHeight = font.heightAtSize(fontSize);

        // Center calculation
        const x = (width - textWidth) / 2;
        const y = (height - textHeight) / 2;

        page.drawText(text, {
          x,
          y,
          size: fontSize,
          font,
          color,
          opacity,
          rotate: degrees(rotation),
        });
        watermarkedPages.push(pageNum);
      }
    }

    const savedBytes = await doc.save();
    return {
      pdfBuffer: Buffer.from(savedBytes),
      totalPages,
      watermarkedPages,
    };
  }

  /**
   * 4. CROP PDF
   * Adjusts page CropBox and MediaBox to specified rectangle or margins.
   */
  public static async cropPdf(
    buffer: Buffer,
    options: CropOptions,
    originalName = "document.pdf"
  ): Promise<{ pdfBuffer: Buffer; totalPages: number; croppedPages: number[] }> {
    const doc = await this.loadPdf(buffer, originalName);
    const totalPages = doc.getPageCount();

    const targetPages = options.pages && options.pages.length > 0
      ? options.pages
      : Array.from({ length: totalPages }, (_, i) => i + 1);

    const croppedPages: number[] = [];

    for (const pageNum of targetPages) {
      if (pageNum < 1 || pageNum > totalPages) {
        throw new AppError(400, "BadRequest", `Page ${pageNum} does not exist. Document has ${totalPages} pages.`);
      }

      const page = doc.getPage(pageNum - 1);
      const { width, height } = page.getSize();

      let cropX = 0;
      let cropY = 0;
      let cropW = width;
      let cropH = height;

      if (options.cropBox) {
        cropX = options.cropBox.x;
        cropY = options.cropBox.y;
        cropW = options.cropBox.width;
        cropH = options.cropBox.height;
      } else if (options.margins) {
        const top = options.margins.top || 0;
        const bottom = options.margins.bottom || 0;
        const left = options.margins.left || 0;
        const right = options.margins.right || 0;

        cropX = left;
        cropY = bottom;
        cropW = width - left - right;
        cropH = height - top - bottom;
      }

      if (cropW <= 10 || cropH <= 10 || cropX < 0 || cropY < 0 || cropX + cropW > width + 5 || cropY + cropH > height + 5) {
        throw new AppError(
          400,
          "BadRequest",
          `Invalid crop dimensions for page ${pageNum}. Resulting area must be positive and within page bounds.`
        );
      }

      page.setCropBox(cropX, cropY, cropW, cropH);
      croppedPages.push(pageNum);
    }

    const savedBytes = await doc.save();
    return {
      pdfBuffer: Buffer.from(savedBytes),
      totalPages,
      croppedPages,
    };
  }

  /**
   * 5. EDIT PDF
   * Applies high-fidelity vector overlays (text, annotations, rectangles, lines, drawings) to designated pages.
   */
  public static async editPdf(
    buffer: Buffer,
    options: EditPdfOptions,
    originalName = "document.pdf"
  ): Promise<{ pdfBuffer: Buffer; totalPages: number; overlaysApplied: number }> {
    if (!options.overlays || options.overlays.length === 0) {
      throw new AppError(400, "BadRequest", "No edit overlays or annotations provided.");
    }

    const doc = await this.loadPdf(buffer, originalName);
    const totalPages = doc.getPageCount();
    const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

    let overlaysApplied = 0;

    for (const elem of options.overlays) {
      if (elem.page < 1 || elem.page > totalPages) {
        throw new AppError(400, "BadRequest", `Overlay target page ${elem.page} is out of bounds (1-${totalPages}).`);
      }

      const page = doc.getPage(elem.page - 1);
      const color = this.parseHexColor(elem.colorHex || "#000000");
      const opacity = elem.opacity !== undefined ? elem.opacity : 1.0;

      switch (elem.type) {
        case "text": {
          if (!elem.text) break;
          page.drawText(elem.text, {
            x: elem.x || 50,
            y: elem.y || 50,
            size: elem.fontSize || 14,
            font: fontRegular,
            color,
            opacity,
          });
          overlaysApplied++;
          break;
        }

        case "highlight": {
          // Yellowish / transparent highlight bar
          const highlightColor = elem.colorHex ? this.parseHexColor(elem.colorHex) : rgb(1.0, 0.95, 0.2);
          page.drawRectangle({
            x: elem.x || 50,
            y: elem.y || 50,
            width: elem.width || 120,
            height: elem.height || 18,
            color: highlightColor,
            opacity: elem.opacity !== undefined ? elem.opacity : 0.35,
          });
          overlaysApplied++;
          break;
        }

        case "rectangle": {
          page.drawRectangle({
            x: elem.x || 50,
            y: elem.y || 50,
            width: elem.width || 100,
            height: elem.height || 50,
            borderColor: color,
            borderWidth: elem.strokeWidth || 1.5,
            opacity,
          });
          overlaysApplied++;
          break;
        }

        case "line": {
          const endX = (elem.x || 50) + (elem.width || 100);
          const endY = (elem.y || 50) + (elem.height || 0);
          page.drawLine({
            start: { x: elem.x || 50, y: elem.y || 50 },
            end: { x: endX, y: endY },
            thickness: elem.strokeWidth || 2,
            color,
            opacity,
          });
          overlaysApplied++;
          break;
        }

        case "drawing": {
          if (elem.points && elem.points.length > 1) {
            for (let i = 0; i < elem.points.length - 1; i++) {
              page.drawLine({
                start: elem.points[i],
                end: elem.points[i + 1],
                thickness: elem.strokeWidth || 2,
                color,
                opacity,
              });
            }
            overlaysApplied++;
          }
          break;
        }

        case "image": {
          if (elem.imageBase64) {
            const imgBuffer = Buffer.from(elem.imageBase64.replace(/^data:image\/\w+;base64,/, ""), "base64");
            let embeddedImage;
            try {
              embeddedImage = await doc.embedPng(imgBuffer);
            } catch {
              embeddedImage = await doc.embedJpg(imgBuffer);
            }
            page.drawImage(embeddedImage, {
              x: elem.x || 50,
              y: elem.y || 50,
              width: elem.width || embeddedImage.width * 0.5,
              height: elem.height || embeddedImage.height * 0.5,
              opacity,
            });
            overlaysApplied++;
          }
          break;
        }
      }
    }

    const savedBytes = await doc.save();
    return {
      pdfBuffer: Buffer.from(savedBytes),
      totalPages,
      overlaysApplied,
    };
  }

  /**
   * 6. INSPECT PDF FORMS
   * Detects interactive form fields, names, types, and values.
   */
  public static async inspectFormFields(
    buffer: Buffer,
    originalName = "document.pdf"
  ): Promise<{ totalFields: number; fields: FormFieldInfo[] }> {
    const doc = await this.loadPdf(buffer, originalName);
    const form = doc.getForm();
    const rawFields = form.getFields();

    const fields: FormFieldInfo[] = [];

    for (const f of rawFields) {
      const name = f.getName();
      const isReadOnly = f.isReadOnly();

      if (f instanceof PDFTextField) {
        fields.push({
          name,
          type: "text",
          value: f.getText() || "",
          isRequired: f.isRequired(),
          isReadOnly,
        });
      } else if (f instanceof PDFCheckBox) {
        fields.push({
          name,
          type: "checkbox",
          value: f.isChecked(),
          isRequired: f.isRequired(),
          isReadOnly,
        });
      } else if (f instanceof PDFRadioGroup) {
        fields.push({
          name,
          type: "radio",
          value: f.getSelected() || "",
          isRequired: f.isRequired(),
          isReadOnly,
          options: f.getOptions(),
        });
      } else if (f instanceof PDFDropdown) {
        const selected = f.getSelected();
        fields.push({
          name,
          type: "dropdown",
          value: selected.length > 0 ? selected[0] : "",
          isRequired: f.isRequired(),
          isReadOnly,
          options: f.getOptions(),
        });
      } else if (f instanceof PDFButton) {
        fields.push({
          name,
          type: "button",
          value: "",
          isRequired: false,
          isReadOnly,
        });
      } else {
        fields.push({
          name,
          type: "unknown",
          value: "",
          isRequired: false,
          isReadOnly,
        });
      }
    }

    return {
      totalFields: fields.length,
      fields,
    };
  }

  /**
   * 6b. FILL PDF FORM
   * Populates form fields with provided values and optionally flattens form to permanent non-editable graphics.
   */
  public static async fillPdfForm(
    buffer: Buffer,
    options: FillFormOptions,
    originalName = "document.pdf"
  ): Promise<{ pdfBuffer: Buffer; totalPages: number; fieldsModified: number; isFlattened: boolean }> {
    const doc = await this.loadPdf(buffer, originalName);
    const form = doc.getForm();
    let fieldsModified = 0;

    const values = options.fields || {};

    for (const [key, val] of Object.entries(values)) {
      try {
        const field = form.getField(key);
        if (!field) continue;

        if (field instanceof PDFTextField) {
          field.setText(String(val ?? ""));
          fieldsModified++;
        } else if (field instanceof PDFCheckBox) {
          if (val === true || val === "true" || val === "1") {
            field.check();
          } else {
            field.uncheck();
          }
          fieldsModified++;
        } else if (field instanceof PDFDropdown) {
          field.select(String(val));
          fieldsModified++;
        } else if (field instanceof PDFRadioGroup) {
          field.select(String(val));
          fieldsModified++;
        }
      } catch {
        // Continue processing other fields gracefully if an individual field throws
      }
    }

    const isFlattened = options.flatten === true;
    if (isFlattened) {
      form.flatten();
    }

    const savedBytes = await doc.save();
    return {
      pdfBuffer: Buffer.from(savedBytes),
      totalPages: doc.getPageCount(),
      fieldsModified,
      isFlattened,
    };
  }
}
