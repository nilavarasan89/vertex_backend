import { AppError } from "../errors/app-error";

export interface AllowedToolDefinition {
  id: string;
  name: string;
  category: "organize" | "optimize" | "convert_to" | "convert_from" | "edit" | "security" | "intelligence";
  backendStatus: "IMPLEMENTED" | "CLIENT_SIDE_ONLY" | "PENDING_IMPLEMENTATION";
  endpoint?: string;
  allowedParams: string[];
  description: string;
}

export interface ValidatedToolCall {
  toolId: string;
  toolName: string;
  category: string;
  endpoint?: string;
  params: Record<string, any>;
  isExecutable: boolean;
  statusMessage: string;
}

export class AiToolAllowlistService {
  /**
   * Explicit allowlist of all 74 tools with verified backend mapping.
   * Operations marked IMPLEMENTED map to real Express routes.
   * Operations marked CLIENT_SIDE_ONLY run in the Flutter app engine.
   */
  public static readonly TOOL_REGISTRY: Record<string, AllowedToolDefinition> = {
    // -------------------------------------------------------------
    // Suite 1: Organize PDF (11 Tools)
    // -------------------------------------------------------------
    pdf_merge: {
      id: "pdf_merge",
      name: "Merge PDF",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/merge",
      allowedParams: ["files", "documentIds", "title"],
      description: "Combine multiple PDF files into one consolidated document",
    },
    pdf_split: {
      id: "pdf_split",
      name: "Split PDF",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/split",
      allowedParams: ["file", "documentId", "mode", "ranges", "pageRanges"],
      description: "Extract individual pages or divide large documents into separate PDFs",
    },
    pdf_organize: {
      id: "pdf_organize",
      name: "Organize Pages",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/organize",
      allowedParams: ["file", "documentId", "pageOrder", "rotations", "deletions"],
      description: "Reorder, rotate, or resequence pages in a PDF",
    },
    pdf_remove_pages: {
      id: "pdf_remove_pages",
      name: "Remove Pages",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/remove-pages",
      allowedParams: ["file", "documentId", "pages"],
      description: "Permanently delete selected pages from a PDF",
    },
    pdf_extract_pages: {
      id: "pdf_extract_pages",
      name: "Extract Pages",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/extract-pages",
      allowedParams: ["file", "documentId", "pages"],
      description: "Extract specific pages into a brand new PDF",
    },
    pdf_rotate: {
      id: "pdf_rotate",
      name: "Rotate PDF",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/rotate",
      allowedParams: ["file", "documentId", "angle", "pages"],
      description: "Rotate specific or all pages by 90, 180, or 270 degrees",
    },
    pdf_scan: {
      id: "pdf_scan",
      name: "Scan to PDF",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/scan-to-pdf",
      allowedParams: ["images", "title", "enhancementMode"],
      description: "Convert captured camera/scanner images into multi-page PDF",
    },
    pdf_alternate_mix: {
      id: "pdf_alternate_mix",
      name: "Alternate & Mix PDF",
      category: "organize",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["fileA", "fileB", "reverseB"],
      description: "Interleave odd and even pages from two scanned PDFs (client Flutter engine)",
    },
    pdf_crop: {
      id: "pdf_crop",
      name: "Crop PDF",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/crop",
      allowedParams: ["file", "documentId", "cropBox", "pages"],
      description: "Crop margins or page bounds of a PDF",
    },
    pdf_reverse_order: {
      id: "pdf_reverse_order",
      name: "Reverse Page Order",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/organize",
      allowedParams: ["file", "documentId", "pageOrder"],
      description: "Reverse all pages in a document (implemented via organize route)",
    },
    pdf_duplicate_pages: {
      id: "pdf_duplicate_pages",
      name: "Duplicate Pages",
      category: "organize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/organize",
      allowedParams: ["file", "documentId", "pageOrder"],
      description: "Duplicate designated pages (implemented via organize route)",
    },

    // -------------------------------------------------------------
    // Suite 2: Optimize PDF (7 Tools)
    // -------------------------------------------------------------
    pdf_compress: {
      id: "pdf_compress",
      name: "Compress PDF",
      category: "optimize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/compress",
      allowedParams: ["file", "documentId", "level"],
      description: "Compress PDF with low, medium, or high reduction presets",
    },
    pdf_smart_compress: {
      id: "pdf_smart_compress",
      name: "Smart File Compressor",
      category: "optimize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/compress",
      allowedParams: ["file", "documentId", "targetSizeBytes", "level"],
      description: "Intelligent PDF compression balancing image downsampling and font subsampling",
    },
    pdf_grayscale: {
      id: "pdf_grayscale",
      name: "Grayscale PDF",
      category: "optimize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/compress",
      allowedParams: ["file", "documentId", "grayscale"],
      description: "Convert color PDF elements and images to monochrome grayscale",
    },
    pdf_flatten: {
      id: "pdf_flatten",
      name: "Flatten PDF",
      category: "optimize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/fill-form",
      allowedParams: ["file", "documentId", "flatten"],
      description: "Merge interactive form fields and annotations permanently into page stream",
    },
    pdf_repair: {
      id: "pdf_repair",
      name: "Repair PDF",
      category: "optimize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/repair",
      allowedParams: ["file", "documentId"],
      description: "Rebuild cross-reference table and fix damaged or truncated PDF structures",
    },
    pdf_linearize: {
      id: "pdf_linearize",
      name: "Linearize PDF (Fast Web View)",
      category: "optimize",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file", "documentId"],
      description: "Restructure PDF for byte-range progressive web rendering (client PDF engine)",
    },
    pdf_archive_pdfa: {
      id: "pdf_archive_pdfa",
      name: "PDF/A Archival",
      category: "optimize",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-pdfa",
      allowedParams: ["file", "documentId", "conformance"],
      description: "Convert document to ISO 19005-1 compliant PDF/A archival format",
    },

    // -------------------------------------------------------------
    // Suite 3: Convert to PDF (11 Tools)
    // -------------------------------------------------------------
    jpg_to_pdf: {
      id: "jpg_to_pdf",
      name: "Image to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/jpg-to-pdf",
      allowedParams: ["images", "orientation", "pageSize", "margin"],
      description: "Convert JPG, PNG, WEBP, or TIFF images into a standardized PDF",
    },
    word_to_pdf: {
      id: "word_to_pdf",
      name: "Word to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/word-to-pdf",
      allowedParams: ["file"],
      description: "Convert DOC and DOCX Word documents into PDF",
    },
    excel_to_pdf: {
      id: "excel_to_pdf",
      name: "Excel to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/excel-to-pdf",
      allowedParams: ["file", "orientation"],
      description: "Convert XLS and XLSX spreadsheets to paginated PDF",
    },
    powerpoint_to_pdf: {
      id: "powerpoint_to_pdf",
      name: "PowerPoint to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/powerpoint-to-pdf",
      allowedParams: ["file"],
      description: "Convert PPT and PPTX slide presentations to PDF",
    },
    text_to_pdf: {
      id: "text_to_pdf",
      name: "Text to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/html-to-pdf",
      allowedParams: ["file", "textContent", "fontSize"],
      description: "Convert plain text files or raw strings to PDF",
    },
    html_to_pdf: {
      id: "html_to_pdf",
      name: "HTML to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/html-to-pdf",
      allowedParams: ["file", "html", "baseUrl"],
      description: "Convert HTML documents or web snippets to PDF",
    },
    rtf_to_pdf: {
      id: "rtf_to_pdf",
      name: "RTF to PDF",
      category: "convert_to",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file"],
      description: "Convert Rich Text Format (RTF) to PDF (mobile on-device converter)",
    },
    epub_to_pdf: {
      id: "epub_to_pdf",
      name: "EPUB to PDF",
      category: "convert_to",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file"],
      description: "Convert electronic publications (EPUB) to PDF (mobile on-device converter)",
    },
    markdown_to_pdf: {
      id: "markdown_to_pdf",
      name: "Markdown to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/html-to-pdf",
      allowedParams: ["file", "markdown"],
      description: "Render Markdown files or markdown syntax into formatted PDF",
    },
    csv_to_pdf: {
      id: "csv_to_pdf",
      name: "CSV to PDF",
      category: "convert_to",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/excel-to-pdf",
      allowedParams: ["file"],
      description: "Tabulate CSV records and export to clean paginated PDF",
    },
    cad_to_pdf: {
      id: "cad_to_pdf",
      name: "CAD/DWG to PDF",
      category: "convert_to",
      backendStatus: "PENDING_IMPLEMENTATION",
      allowedParams: ["file"],
      description: "Convert engineering CAD and DWG blueprints to PDF (scheduled for cloud CAD engine)",
    },

    // -------------------------------------------------------------
    // Suite 4: Convert from PDF (10 Tools)
    // -------------------------------------------------------------
    pdf_to_jpg: {
      id: "pdf_to_jpg",
      name: "PDF to JPG/PNG",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-jpg",
      allowedParams: ["file", "documentId", "format", "dpi"],
      description: "Render PDF pages into high-resolution JPG or PNG images",
    },
    pdf_to_word: {
      id: "pdf_to_word",
      name: "PDF to Word (DOCX)",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-word",
      allowedParams: ["file", "documentId"],
      description: "Convert PDF documents into editable Microsoft Word DOCX",
    },
    pdf_to_excel: {
      id: "pdf_to_excel",
      name: "PDF to Excel (XLSX)",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-excel",
      allowedParams: ["file", "documentId"],
      description: "Extract structured tables from PDF into Excel worksheets",
    },
    pdf_to_powerpoint: {
      id: "pdf_to_powerpoint",
      name: "PDF to PowerPoint (PPTX)",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-powerpoint",
      allowedParams: ["file", "documentId"],
      description: "Convert PDF pages into PowerPoint presentation slides",
    },
    pdf_to_text: {
      id: "pdf_to_text",
      name: "PDF to Text (TXT)",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/ocr",
      allowedParams: ["file", "documentId"],
      description: "Extract raw textual content from PDF into plain TXT format",
    },
    pdf_to_html: {
      id: "pdf_to_html",
      name: "PDF to HTML",
      category: "convert_from",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file", "documentId"],
      description: "Convert PDF layout and text into structured HTML/CSS (client engine)",
    },
    pdf_to_csv: {
      id: "pdf_to_csv",
      name: "PDF to CSV",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-excel",
      allowedParams: ["file", "documentId"],
      description: "Extract tabular PDF data and format as CSV",
    },
    pdf_to_rtf: {
      id: "pdf_to_rtf",
      name: "PDF to RTF",
      category: "convert_from",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file", "documentId"],
      description: "Export PDF content to Rich Text Format",
    },
    pdf_to_epub: {
      id: "pdf_to_epub",
      name: "PDF to EPUB",
      category: "convert_from",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file", "documentId"],
      description: "Convert reflowable text from PDF into EPUB ebook format",
    },
    pdf_to_pdfa: {
      id: "pdf_to_pdfa",
      name: "PDF to PDF/A",
      category: "convert_from",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-pdfa",
      allowedParams: ["file", "documentId", "conformance"],
      description: "Convert document to long-term archiving standard PDF/A",
    },

    // -------------------------------------------------------------
    // Suite 5: Edit PDF (14 Tools)
    // -------------------------------------------------------------
    pdf_page_numbers: {
      id: "pdf_page_numbers",
      name: "Add Page Numbers",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/page-numbers",
      allowedParams: ["file", "documentId", "position", "startNumber", "format"],
      description: "Stamp customized pagination numbering across document pages",
    },
    pdf_watermark: {
      id: "pdf_watermark",
      name: "Watermark PDF",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/watermark",
      allowedParams: ["file", "documentId", "text", "opacity", "rotation", "fontSize"],
      description: "Stamp customizable text or image watermark diagonally or centered",
    },
    pdf_header_footer: {
      id: "pdf_header_footer",
      name: "Header & Footer",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/page-numbers",
      allowedParams: ["file", "documentId", "headerText", "footerText"],
      description: "Add recurring headers and footers to all pages",
    },
    pdf_edit_text: {
      id: "pdf_edit_text",
      name: "Edit PDF Text",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/edit",
      allowedParams: ["file", "documentId", "edits"],
      description: "Replace, modify, or insert textual blocks into existing PDF pages",
    },
    pdf_draw_highlight: {
      id: "pdf_draw_highlight",
      name: "Draw & Highlight",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/edit",
      allowedParams: ["file", "documentId", "strokes", "highlights"],
      description: "Freehand vector drawing and semitransparent text highlighting",
    },
    pdf_shapes_lines: {
      id: "pdf_shapes_lines",
      name: "Add Shapes & Lines",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/edit",
      allowedParams: ["file", "documentId", "shapes"],
      description: "Draw geometric rectangles, circles, arrows, and dividers",
    },
    pdf_insert_images: {
      id: "pdf_insert_images",
      name: "Insert Images",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/edit",
      allowedParams: ["file", "documentId", "images"],
      description: "Insert photos, stamps, or logos into PDF pages at precise coordinates",
    },
    pdf_redact: {
      id: "pdf_redact",
      name: "Redact Sensitive Data",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/redact",
      allowedParams: ["file", "documentId", "redactions", "sanitizeMetadata"],
      description: "Permanently scrub sensitive text, PII, and underlying vectors",
    },
    pdf_fill_form: {
      id: "pdf_fill_form",
      name: "Fill & Sign Forms",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/fill-form",
      allowedParams: ["file", "documentId", "fields", "flatten"],
      description: "Populate interactive AcroForm fields and flatten output",
    },
    pdf_form_builder: {
      id: "pdf_form_builder",
      name: "PDF Form Builder",
      category: "edit",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file", "fields"],
      description: "Create interactive textboxes, checkboxes, and radio buttons (mobile canvas)",
    },
    pdf_annotations: {
      id: "pdf_annotations",
      name: "Page Annotations",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/edit",
      allowedParams: ["file", "documentId", "annotations"],
      description: "Add sticky notes, comments, and review callouts",
    },
    pdf_measurement: {
      id: "pdf_measurement",
      name: "Measurement Tools",
      category: "edit",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["scale", "unit"],
      description: "Measure distances, areas, and angles on PDF drawings (client UI tool)",
    },
    pdf_compare: {
      id: "pdf_compare",
      name: "Compare Two PDFs",
      category: "edit",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/compare",
      allowedParams: ["fileA", "fileB", "files"],
      description: "Diff two revisions of a PDF and highlight visual and textual variances",
    },
    pdf_invert_colors: {
      id: "pdf_invert_colors",
      name: "Color Inversion (Dark Mode)",
      category: "edit",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file"],
      description: "Invert luminance of PDF pages for comfortable nighttime reading (client renderer)",
    },

    // -------------------------------------------------------------
    // Suite 6: Security & Signatures (11 Tools)
    // -------------------------------------------------------------
    pdf_protect: {
      id: "pdf_protect",
      name: "Encrypt PDF",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/protect",
      allowedParams: ["file", "documentId", "userPassword", "ownerPassword", "permissions"],
      description: "Lock PDF with military-grade AES-256 encryption and permission flags",
    },
    pdf_unlock: {
      id: "pdf_unlock",
      name: "Decrypt PDF (Unlock)",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/unlock",
      allowedParams: ["file", "documentId", "password"],
      description: "Remove encryption and decrypt password-protected PDF",
    },
    pdf_sign: {
      id: "pdf_sign",
      name: "Digital Signature",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/sign",
      allowedParams: ["file", "documentId", "signatureData", "page", "x", "y", "width", "height"],
      description: "Affix cryptographic digital signature or visual e-signature stamp",
    },
    pdf_verify_signature: {
      id: "pdf_verify_signature",
      name: "Verify Signatures",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/unlock",
      allowedParams: ["file", "documentId"],
      description: "Verify digital certificate integrity and modification timestamps",
    },
    pdf_remove_password: {
      id: "pdf_remove_password",
      name: "Remove PDF Password",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/unlock",
      allowedParams: ["file", "documentId", "password"],
      description: "Strip master owner password permanently from a document",
    },
    pdf_change_permissions: {
      id: "pdf_change_permissions",
      name: "Change PDF Permissions",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/protect",
      allowedParams: ["file", "documentId", "permissions"],
      description: "Update printing, copying, and extraction rights on encrypted documents",
    },
    pdf_redact_metadata: {
      id: "pdf_redact_metadata",
      name: "Redact Text Metadata",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/redact",
      allowedParams: ["file", "documentId", "sanitizeMetadata"],
      description: "Wipe author, creator, GPS location, and creation software metadata",
    },
    pdf_request_signatures: {
      id: "pdf_request_signatures",
      name: "Request Signatures",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/signature-requests",
      allowedParams: ["title", "message", "recipients", "fields", "file", "documentId"],
      description: "Send multi-party digital signature invitation workflow via SMTP email",
    },
    pdf_audit_signatures: {
      id: "pdf_audit_signatures",
      name: "Audit Signature Log",
      category: "security",
      backendStatus: "IMPLEMENTED",
      endpoint: "GET /api/signature-requests/:id/audit",
      allowedParams: ["requestId"],
      description: "Generate legally admissible cryptographic audit certificate for signed PDFs",
    },
    pdf_certificate_manager: {
      id: "pdf_certificate_manager",
      name: "Certificate Manager",
      category: "security",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["certificateType"],
      description: "Manage X.509 user signing certificates and private keys on device",
    },
    pdf_timestamp_verification: {
      id: "pdf_timestamp_verification",
      name: "Timestamp Verification",
      category: "security",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file"],
      description: "Validate RFC 3161 trusted timestamp authority tokens on signed documents",
    },

    // -------------------------------------------------------------
    // Suite 7: Document Intelligence & OCR (10 Tools)
    // -------------------------------------------------------------
    ocr_text_recognition: {
      id: "ocr_text_recognition",
      name: "OCR Text Recognition",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/ocr/recognize",
      allowedParams: ["file", "documentId", "language"],
      description: "Perform optical character recognition to extract editable text from scanned pages",
    },
    ocr_table_extraction: {
      id: "ocr_table_extraction",
      name: "OCR Table Extraction",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/pdf-to-excel",
      allowedParams: ["file", "documentId"],
      description: "Detect grid structures, column boundaries, and extract spreadsheet tables",
    },
    ai_document_summary: {
      id: "ai_document_summary",
      name: "Document Summary AI",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/ai/summarize",
      allowedParams: ["file", "documentId", "mode", "length"],
      description: "Generate executive bullet-point or comprehensive document abstracts",
    },
    ai_document_qa: {
      id: "ai_document_qa",
      name: "Document Q&A AI",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/ai/conversations/:id/messages",
      allowedParams: ["conversationId", "message"],
      description: "Conversational question-answering grounded strictly on indexed PDF content",
    },
    ai_invoice_parser: {
      id: "ai_invoice_parser",
      name: "Invoice & Receipt Parser",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/ai/summarize",
      allowedParams: ["file", "documentId"],
      description: "Extract line items, GST/VAT tax numbers, totals, and due dates",
    },
    ai_id_card_scanner: {
      id: "ai_id_card_scanner",
      name: "Identity Card Scanner",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/ocr/recognize",
      allowedParams: ["image", "idType"],
      description: "Detect and extract fields from national IDs, passports, and driver licenses",
    },
    ai_business_card_scanner: {
      id: "ai_business_card_scanner",
      name: "Business Card Scanner",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/ocr/recognize",
      allowedParams: ["image"],
      description: "Parse contact name, phone, email, company, and job title into VCF format",
    },
    ai_language_translator: {
      id: "ai_language_translator",
      name: "Language Translator",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/ai/translate",
      allowedParams: ["file", "documentId", "targetLanguage", "sourceLanguage"],
      description: "Translate full PDF document while preserving original layout and styles",
    },
    ai_formula_extractor: {
      id: "ai_formula_extractor",
      name: "Formula & Math Extraction",
      category: "intelligence",
      backendStatus: "CLIENT_SIDE_ONLY",
      allowedParams: ["file", "region"],
      description: "Convert mathematical expressions in PDFs into LaTeX equations",
    },
    ai_document_categorizer: {
      id: "ai_document_categorizer",
      name: "Smart Document Categorizer",
      category: "intelligence",
      backendStatus: "IMPLEMENTED",
      endpoint: "POST /api/pdf/ai/summarize",
      allowedParams: ["file", "documentId"],
      description: "Automatically tag and sort documents into legal, financial, medical, or receipts",
    },
  };

  /**
   * Sanitizes parameter values to prevent command injection, directory traversal,
   * SQL injection, or code execution.
   */
  public static sanitizeParameterValue(val: any): any {
    if (typeof val === "string") {
      // Reject dangerous shell or code injection tokens
      const dangerousPatterns = [
        /\.\.\//, // Directory traversal unix
        /\.\.\\/, // Directory traversal windows
        /[;&|`$><]/, // Shell command delimiters
        /(\bselect\b|\bdrop\b|\bdelete\b|\binsert\b|\bupdate\b).*\bfrom\b/i, // Basic SQL injection attempt
      ];

      for (const pattern of dangerousPatterns) {
        if (pattern.test(val)) {
          throw new AppError(
            400,
            "INVALID_PARAMETER_VALUE",
            `Parameter value contains illegal or unsafe characters/patterns: ${val.substring(0, 30)}`
          );
        }
      }
      return val.trim();
    }

    if (Array.isArray(val)) {
      return val.map((v) => this.sanitizeParameterValue(v));
    }

    if (typeof val === "object" && val !== null) {
      const cleanObj: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        cleanObj[k] = this.sanitizeParameterValue(v);
      }
      return cleanObj;
    }

    return val;
  }

  /**
   * Validates tool request against the explicit allowlist.
   * Ensures no arbitrary code, shell commands, or unlisted tools are accepted.
   */
  public static validateToolSelection(
    toolId: string,
    rawParams: Record<string, any> = {}
  ): ValidatedToolCall {
    const cleanId = (toolId || "").trim().toLowerCase();

    const tool = this.TOOL_REGISTRY[cleanId];
    if (!tool) {
      throw new AppError(
        400,
        "UNRECOGNIZED_TOOL",
        `Tool '${toolId}' is not in the verified Vertex Docs tool registry. Valid tool IDs: ${Object.keys(
          this.TOOL_REGISTRY
        ).slice(0, 10).join(", ")}...`
      );
    }

    if (tool.backendStatus === "PENDING_IMPLEMENTATION") {
      throw new AppError(
        501,
        "TOOL_NOT_IMPLEMENTED_ON_BACKEND",
        `Tool '${tool.name}' is scheduled for development and does not have an active backend engine yet.`
      );
    }

    // Sanitize parameters
    const sanitizedParams: Record<string, any> = {};
    for (const [key, val] of Object.entries(rawParams)) {
      if (!tool.allowedParams.includes(key)) {
        // Discard unknown/unwhitelisted parameters silently or reject
        continue;
      }
      sanitizedParams[key] = this.sanitizeParameterValue(val);
    }

    const isExecutable = tool.backendStatus === "IMPLEMENTED";
    const statusMessage = isExecutable
      ? `Tool '${tool.name}' is verified and maps to ${tool.endpoint}.`
      : `Tool '${tool.name}' operates on-device inside the Flutter client engine.`;

    return {
      toolId: tool.id,
      toolName: tool.name,
      category: tool.category,
      endpoint: tool.endpoint,
      params: sanitizedParams,
      isExecutable,
      statusMessage,
    };
  }

  /**
   * Returns a complete breakdown report of all 74 tools and their backend implementation status.
   */
  public static getToolStatusReport(): {
    totalTools: number;
    backendImplemented: number;
    clientSideOnly: number;
    pendingImplementation: number;
    tools: AllowedToolDefinition[];
  } {
    const tools = Object.values(this.TOOL_REGISTRY);
    const backendImplemented = tools.filter((t) => t.backendStatus === "IMPLEMENTED").length;
    const clientSideOnly = tools.filter((t) => t.backendStatus === "CLIENT_SIDE_ONLY").length;
    const pendingImplementation = tools.filter((t) => t.backendStatus === "PENDING_IMPLEMENTATION").length;

    return {
      totalTools: tools.length,
      backendImplemented,
      clientSideOnly,
      pendingImplementation,
      tools,
    };
  }
}
