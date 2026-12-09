import { FeatureDefinition } from "./types/assistant.types";

/**
 * Centralized feature registry for all Vertex Docs Mobile tools.
 * All features are verified against real mobile screens and backend capabilities.
 * Unimplemented features are strictly flagged as UNAVAILABLE or COMING_SOON.
 */
export class FeatureRegistry {
  private static readonly features: FeatureDefinition[] = [
    // ==========================================
    // 1. Organize PDF
    // ==========================================
    {
      id: "pdf_merge",
      name: "Merge PDF",
      category: "organize",
      description: "Combine multiple PDF files into one consolidated document with custom page ordering",
      keywords: ["merge", "combine", "join", "concatenate", "bundle", "stitch", "unite", "multiple pdfs", "together", "merge documents", "consolidate"],
      synonyms: ["append pdf", "amalgamate", "fuse pdf", "bind pdfs"],
      supportedInputs: [
        {
          name: "files",
          type: "file[]",
          description: "Two or more PDF files to combine",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/merge",
      isProOnly: false,
    },
    {
      id: "pdf_split",
      name: "Split PDF",
      category: "organize",
      description: "Extract individual pages or divide large documents into separate PDF files",
      keywords: ["split", "separate", "divide", "break", "cut", "burst", "single pages", "ranges", "split pdf", "slice"],
      synonyms: ["disassemble", "unbundle", "detach pages"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document to divide",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "mode",
          type: "string",
          description: "Splitting strategy (single_pages or custom range)",
          options: ["single_pages", "range"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/split",
      isProOnly: false,
    },
    {
      id: "pdf_remove_pages",
      name: "Remove Pages",
      category: "organize",
      description: "Permanently delete selected pages from your document and export the trimmed PDF",
      keywords: ["remove pages", "delete page", "drop page", "exclude page", "strip page", "trash page", "erase page", "delete sheets"],
      synonyms: ["omit pages", "prune pdf", "cut page"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Target PDF document",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "pages",
          type: "number",
          description: "List of 1-based page indices to delete",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/remove_pages",
      isProOnly: false,
    },
    {
      id: "pdf_extract_pages",
      name: "Extract Pages",
      category: "organize",
      description: "Select specific page ranges and save as a new PDF document",
      keywords: ["extract pages", "pull pages", "save pages", "select pages", "export pages", "subset", "grab pages"],
      synonyms: ["isolate pages", "take out pages", "filter pages"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Source PDF document",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "pageRange",
          type: "string",
          description: "Comma-separated ranges, e.g., '1-3, 5, 8-10'",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/extract_pages",
      isProOnly: false,
    },
    {
      id: "pdf_organize",
      name: "Organize PDF",
      category: "organize",
      description: "Visually sort, rotate, duplicate, or delete document pages with drag-and-drop",
      keywords: ["organize", "reorder", "rearrange", "sort pages", "duplicate page", "manage pages", "page order", "swap pages"],
      synonyms: ["restructure pdf", "shuffle pages", "order pdf"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Target PDF to organize",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/organize",
      isProOnly: false,
    },
    {
      id: "pdf_scan",
      name: "Scan to PDF",
      category: "organize",
      description: "Capture camera photos or gallery images into a clean multi-page PDF",
      keywords: ["scan", "camera", "photo to pdf", "picture to pdf", "camera scan", "capture", "receipt scan", "id scan", "take photo"],
      synonyms: ["scanner", "document scanner", "mobile scan"],
      supportedInputs: [
        {
          name: "images",
          type: "file[]",
          description: "Camera photos or gallery captures",
          mimeTypes: ["image/jpeg", "image/png"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/scan_to_pdf",
      isProOnly: false,
    },

    // ==========================================
    // 2. Optimize PDF
    // ==========================================
    {
      id: "pdf_compress",
      name: "Compress PDF",
      category: "optimize",
      description: "Optimize streams and reduce file size with real-time compression telemetry",
      keywords: ["compress", "reduce size", "make smaller", "shrink", "optimize", "downsize", "compress file", "file size", "mb to kb", "too big", "reduce mb", "smaller file"],
      synonyms: ["deflate", "compact pdf", "minimize size", "lighten pdf"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Target PDF to compress",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "quality",
          type: "string",
          description: "Compression level",
          options: ["high", "medium", "low"],
          required: false,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/compress",
      isProOnly: false,
    },
    {
      id: "pdf_repair",
      name: "Repair PDF",
      category: "optimize",
      description: "Detect corruption, fix invalid xref tables and rebuild damaged PDF structures",
      keywords: ["repair", "fix pdf", "corrupt pdf", "broken pdf", "damaged pdf", "unreadable pdf", "restore pdf", "corrupted document", "fix damaged"],
      synonyms: ["mend pdf", "salvage pdf", "recover pdf"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Damaged or corrupted PDF",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/repair",
      isProOnly: false,
    },
    {
      id: "pdf_ocr",
      name: "OCR PDF",
      category: "optimize",
      description: "Extract text from scanned pages and images to generate a searchable PDF",
      keywords: ["ocr", "optical character recognition", "scanned text", "extract text from image", "searchable pdf", "recognize text", "read text from scan"],
      synonyms: ["text recognition", "image text extract"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Scanned PDF document",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/ocr",
      isProOnly: false,
    },

    // ==========================================
    // 3. Convert PDF (Conversions)
    // ==========================================
    {
      id: "word_to_pdf",
      name: "Word to PDF",
      category: "convert",
      description: "Convert Word DOC and DOCX files into formatted PDF documents",
      keywords: ["word to pdf", "docx to pdf", "doc to pdf", "convert word to pdf", "export word to pdf", "save docx as pdf", "make docx pdf", "turn word into pdf"],
      synonyms: ["docx converter", "word exporter"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Word document (.doc or .docx)",
          mimeTypes: [
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/msword",
          ],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/word_to_pdf",
      isProOnly: false,
    },
    {
      id: "pdf_to_word",
      name: "PDF to Word",
      category: "convert",
      description: "Convert PDF structure and text into an editable Word document (.docx)",
      keywords: ["pdf to word", "pdf to docx", "pdf to doc", "convert pdf to word", "editable word from pdf", "turn pdf into word", "export to docx"],
      synonyms: ["pdf docx converter", "edit pdf in word"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document to convert to Word",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/pdf_to_word",
      isProOnly: false,
    },
    {
      id: "jpg_to_pdf",
      name: "JPG to PDF",
      category: "convert",
      description: "Convert JPG and PNG pictures into an A4 or Letter multi-page PDF document",
      keywords: ["jpg to pdf", "png to pdf", "image to pdf", "photos to pdf", "convert images to pdf", "jpeg to pdf", "pictures to pdf"],
      synonyms: ["image compiler", "photo binder"],
      supportedInputs: [
        {
          name: "images",
          type: "file[]",
          description: "One or more image files",
          mimeTypes: ["image/jpeg", "image/png", "image/webp"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/jpg_to_pdf",
      isProOnly: false,
    },
    {
      id: "pdf_to_jpg",
      name: "PDF to JPG",
      category: "convert",
      description: "Convert PDF pages into high-resolution JPG or PNG images and download ZIP archive",
      keywords: ["pdf to jpg", "pdf to png", "pdf to image", "save pages as images", "export pdf pages as jpg", "extract images from pdf"],
      synonyms: ["rasterize pdf", "render pdf to image"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document to render",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/pdf_to_jpg",
      isProOnly: false,
    },
    {
      id: "excel_to_pdf",
      name: "Excel to PDF",
      category: "convert",
      description: "Convert spreadsheets, workbooks, and tables into formatted PDF sheets",
      keywords: ["excel to pdf", "xlsx to pdf", "xls to pdf", "sheet to pdf", "spreadsheet to pdf", "convert excel to pdf"],
      synonyms: ["export sheet", "workbook to pdf"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Excel spreadsheet (.xlsx or .xls)",
          mimeTypes: [
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-excel",
          ],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/excel_to_pdf",
      isProOnly: false,
    },
    {
      id: "pdf_to_excel",
      name: "PDF to Excel",
      category: "convert",
      description: "Detect tabular grids in PDF and export to structured XLSX worksheets",
      keywords: ["pdf to excel", "pdf to xlsx", "pdf to xls", "tables to excel", "extract table to spreadsheet", "pdf to sheet", "convert table"],
      synonyms: ["table scraper", "spreadsheet exporter"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Tabular PDF document",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/pdf_to_excel",
      isProOnly: false,
    },
    {
      id: "powerpoint_to_pdf",
      name: "PowerPoint to PDF",
      category: "convert",
      description: "Export slide presentations directly into 16:9 PDF pages",
      keywords: ["powerpoint to pdf", "pptx to pdf", "ppt to pdf", "presentation to pdf", "slides to pdf", "convert ppt to pdf"],
      synonyms: ["slides exporter", "presentation compiler"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PowerPoint presentation (.pptx or .ppt)",
          mimeTypes: [
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/vnd.ms-powerpoint",
          ],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/powerpoint_to_pdf",
      isProOnly: false,
    },
    {
      id: "pdf_to_powerpoint",
      name: "PDF to PowerPoint",
      category: "convert",
      description: "Convert PDF pages into editable PowerPoint 16:9 presentation slides",
      keywords: ["pdf to powerpoint", "pdf to pptx", "pdf to ppt", "pdf to slides", "convert pdf to presentation"],
      synonyms: ["pdf to presentation", "pdf to pitch deck"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document to convert to slides",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/pdf_to_powerpoint",
      isProOnly: false,
    },
    {
      id: "html_to_pdf",
      name: "HTML to PDF",
      category: "convert",
      description: "Convert HTML content, code, and web documents into clean PDF documents",
      keywords: ["html to pdf", "webpage to pdf", "web to pdf", "url to pdf", "convert html to pdf", "save html as pdf"],
      synonyms: ["web exporter", "html renderer"],
      supportedInputs: [
        {
          name: "content",
          type: "string",
          description: "Raw HTML code or web URL",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/html_to_pdf",
      isProOnly: false,
    },
    {
      id: "pdf_to_pdfa",
      name: "PDF to PDF/A",
      category: "convert",
      description: "Convert PDF to ISO 19005 archival standards (PDF/A-1b, A-2b) for long-term preservation",
      keywords: ["pdf to pdfa", "pdf/a", "archive pdf", "iso 19005", "archival standard", "long term preservation", "compliance pdf"],
      synonyms: ["iso compliance", "legal archival"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF to conform to PDF/A standard",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/pdf_to_pdfa",
      isProOnly: false,
    },

    // ==========================================
    // 4. Edit PDF
    // ==========================================
    {
      id: "pdf_rotate",
      name: "Rotate PDF",
      category: "edit",
      description: "Rotate pages by 90°, 180°, or 270° orientation",
      keywords: ["rotate", "turn upside down", "flip page", "sideways", "orientation", "rotate 90", "rotate 180", "landscape to portrait", "fix upside down"],
      synonyms: ["pivot pages", "reorient pdf", "spin pages"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Target PDF",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "degrees",
          type: "number",
          description: "Rotation angle (90, 180, or 270)",
          options: ["90", "180", "270"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/rotate",
      isProOnly: false,
    },
    {
      id: "pdf_page_numbers",
      name: "Add Page Numbers",
      category: "edit",
      description: "Position numbers, configure formatting, styling, typography, and margins",
      keywords: ["page numbers", "number pages", "pagination", "add numbering", "header footer numbers", "bates numbering", "paginate"],
      synonyms: ["numbering stamp", "sheet counter"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF to paginate",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "position",
          type: "string",
          description: "Position on page (bottom-center, bottom-right, etc.)",
          required: false,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/page_numbers",
      isProOnly: false,
    },
    {
      id: "pdf_watermark",
      name: "Add Watermark",
      category: "edit",
      description: "Stamp text or image watermarks with custom rotation, opacity, and layering",
      keywords: ["watermark", "stamp", "confidential stamp", "draft watermark", "copyright watermark", "overlay text", "add watermark", "branding stamp"],
      synonyms: ["emboss", "security stamp", "translucent mark"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Target PDF",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "text",
          type: "string",
          description: "Watermark text, e.g. 'CONFIDENTIAL' or 'DRAFT'",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/watermark",
      isProOnly: false,
    },
    {
      id: "pdf_crop",
      name: "Crop PDF",
      category: "edit",
      description: "Adjust margins and crop pages without raster quality loss",
      keywords: ["crop", "trim margins", "cut edges", "trim whitespace", "resize bounds", "crop pdf", "clip margins"],
      synonyms: ["shave borders", "tighten margins"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF to crop",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/crop",
      isProOnly: false,
    },
    {
      id: "pdf_edit",
      name: "Edit PDF",
      category: "edit",
      description: "Add vector text, shapes, highlights, drawing, and custom stamps on PDF pages",
      keywords: ["edit pdf", "annotate", "draw on pdf", "highlight text", "add text to pdf", "markup pdf", "type on pdf", "pen on pdf", "draw line"],
      synonyms: ["pdf annotator", "markup tool"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF to edit or annotate",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/edit",
      isProOnly: false,
    },
    {
      id: "pdf_forms",
      name: "PDF Forms",
      category: "edit",
      description: "Detect, interactively fill, and flatten interactive AcroForms",
      keywords: ["forms", "fill form", "acroform", "form fields", "fillable pdf", "flatten form", "type in form", "interactive form"],
      synonyms: ["form filler", "acroform manager"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Fillable AcroForm PDF",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/forms",
      isProOnly: false,
    },
    {
      id: "word_editor",
      name: "Word & Document Editor",
      category: "edit",
      description: "Draft, format, and design documents on an interactive A4 canvas with OpenXML export",
      keywords: ["word editor", "create document", "write document", "draft document", "blank document", "new doc", "richtext", "word processor", "start blank", "write letter"],
      synonyms: ["document creator", "text processor"],
      supportedInputs: [],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/editor/word",
      isProOnly: false,
    },
    {
      id: "automated_workflows",
      name: "Automated Workflows",
      category: "edit",
      description: "Create autonomous execution rules to auto-compress, watermark & index on import",
      keywords: ["workflow", "automate", "automation rule", "batch process", "auto watermark", "auto compress", "pipeline", "automated action"],
      synonyms: ["batch pipeline", "auto processor"],
      supportedInputs: [],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/workflows",
      isProOnly: false,
    },

    // ==========================================
    // 5. PDF Security
    // ==========================================
    {
      id: "pdf_protect",
      name: "Protect PDF",
      category: "security",
      description: "AES-256 password encryption and granular permission restrictions",
      keywords: ["protect", "encrypt", "password protect", "lock pdf", "secure pdf", "restrict access", "password", "encryption", "set password", "lock document"],
      synonyms: ["secure with password", "cipher pdf", "restrict printing"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF to encrypt",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "password",
          type: "string",
          description: "Encryption password",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/protect",
      isProOnly: false,
    },
    {
      id: "pdf_unlock",
      name: "Unlock PDF",
      category: "security",
      description: "Remove security restrictions from authorized password-protected files",
      keywords: ["unlock", "decrypt", "remove password", "unprotect", "open locked pdf", "strip password", "remove security", "unencrypt"],
      synonyms: ["decipher pdf", "clear password"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Password-protected PDF",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "password",
          type: "string",
          description: "Current owner or user password",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/unlock",
      isProOnly: false,
    },
    {
      id: "pdf_sign",
      name: "Sign PDF",
      category: "security",
      description: "Draw signatures, upload image stamps or sign documents with certificates",
      keywords: ["sign", "signature", "e-sign", "digital signature", "sign document", "initial", "autograph", "put signature", "affix signature"],
      synonyms: ["sign contract", "electronic signature"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document requiring signature",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/sign",
      isProOnly: false,
    },
    {
      id: "pdf_redact",
      name: "Redact PDF",
      category: "security",
      description: "Irreversible content sanitization, stream purging, and metadata wipe",
      keywords: ["redact", "black out", "hide sensitive info", "censor", "sanitize", "mask ssn", "hide data", "confidential wipe", "remove pii"],
      synonyms: ["blackout text", "scrub sensitive data"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "Document with sensitive information",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/redact",
      isProOnly: false,
    },
    {
      id: "pdf_compare",
      name: "Compare PDF",
      category: "security",
      description: "Page-by-page token diffs, additions, deletions, and side-by-side comparison reports",
      keywords: ["compare", "diff", "difference", "compare two pdfs", "version comparison", "what changed", "check revisions", "side by side"],
      synonyms: ["document diff", "contrast versions"],
      supportedInputs: [
        {
          name: "fileA",
          type: "file",
          description: "First PDF version",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "fileB",
          type: "file",
          description: "Second PDF version",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_tools/compare",
      isProOnly: false,
    },

    // ==========================================
    // 6. AI Tools & Intelligence
    // ==========================================
    {
      id: "ai_pdf_summarizer",
      name: "AI PDF Summarizer",
      category: "ai",
      description: "Multi-mode executive, detailed, bullet & chapter summaries generated by real AI",
      keywords: ["summarize", "summary", "tldr", "key points", "overview", "executive summary", "brief", "abstract", "summarize document", "recap"],
      synonyms: ["digest", "condense document", "read for me"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document to summarize",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "mode",
          type: "string",
          description: "Summary format",
          options: ["executive", "detailed", "bullets", "chapter"],
          required: false,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_intelligence/summarize",
      isProOnly: false,
    },
    {
      id: "pdf_translator",
      name: "PDF Translator",
      category: "ai",
      description: "Multilingual document translation with Unicode preservation for Tamil, Hindi & global languages",
      keywords: ["translate", "translation", "tamil", "hindi", "language", "translate to tamil", "convert language", "multilingual", "tamil translation", "translate pdf"],
      synonyms: ["language converter", "localize pdf"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF document to translate",
          mimeTypes: ["application/pdf"],
          required: true,
        },
        {
          name: "targetLanguage",
          type: "string",
          description: "Target language code or name (e.g., 'Tamil', 'Hindi', 'Spanish')",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_intelligence/translate",
      isProOnly: false,
    },
    {
      id: "pdf_to_markdown",
      name: "PDF to Markdown",
      category: "ai",
      description: "Structure-aware headings, tables, lists and split-screen Markdown conversion",
      keywords: ["markdown", "pdf to markdown", "pdf to md", "extract markdown", "convert to markdown", "structured markdown"],
      synonyms: ["md exporter", "markdown converter"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "PDF to transform into markdown",
          mimeTypes: ["application/pdf"],
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_intelligence/markdown",
      isProOnly: false,
    },
    {
      id: "ai_chat_assistant",
      name: "Vertex AI Assistant",
      category: "ai",
      description: "Interactive Q&A chat grounded directly in uploaded documents with exact page-level citations",
      keywords: ["ask", "chat", "question", "inquire", "explain", "ai assistant", "find in document", "q&a", "chat with doc", "ask questions"],
      synonyms: ["document chatbot", "rag assistant", "document interrogation"],
      supportedInputs: [
        {
          name: "question",
          type: "string",
          description: "Question about the document content",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/ai_chat",
      isProOnly: false,
    },
    {
      id: "ai_document_history",
      name: "AI Document History",
      category: "ai",
      description: "Chronological audit archive of generated summaries, translations & document exports",
      keywords: ["ai history", "history", "previous summaries", "past translations", "audit trail", "view exports", "prior ai tasks"],
      synonyms: ["ai archive", "intelligence log"],
      supportedInputs: [],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/pdf_intelligence/history",
      isProOnly: false,
    },

    // ==========================================
    // 7. Storage & Vaults
    // ==========================================
    {
      id: "local_vault",
      name: "Local Vault Storage",
      category: "storage",
      description: "100% offline, app-private encrypted device storage with zero cloud quota impact",
      keywords: ["local vault", "offline", "device only", "store offline", "phone storage", "private storage", "zero cloud", "no upload", "keep on phone", "local only", "air gapped"],
      synonyms: ["sandbox storage", "on device memory", "offline vault"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "File to store privately on device",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/documents?filter=local",
      isProOnly: false,
    },
    {
      id: "cloud_vault",
      name: "Cloud Vault Storage",
      category: "storage",
      description: "Secure encrypted AWS S3 cloud backup with multi-device sync and 5 GB quota",
      keywords: ["cloud vault", "cloud storage", "sync across devices", "backup", "cloud backup", "multi device", "remote access", "upgrade to pro", "5 gb cloud", "sync pc phone"],
      synonyms: ["remote storage", "cloud backup", "cross device sync"],
      supportedInputs: [
        {
          name: "file",
          type: "file",
          description: "File to synchronize to cloud",
          required: true,
        },
      ],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/documents?filter=cloud",
      isProOnly: false,
    },
    {
      id: "pro_subscription",
      name: "Vertex Docs Pro",
      category: "general",
      description: "Upgrade to Pro for 5 GB cloud storage, unlimited PDF tools and Razorpay subscription",
      keywords: ["pro", "upgrade", "subscription", "price", "pricing", "plan", "buy", "purchase", "razorpay"],
      synonyms: ["premium", "pro plan", "membership"],
      supportedInputs: [],
      availabilityStatus: "AVAILABLE",
      navigationRoute: "/subscription/upgrade",
      isProOnly: false,
    },

    // ==========================================
    // 8. Unimplemented Features (Strictly flagged)
    // ==========================================
    {
      id: "cloud_ocr_pipeline",
      name: "Cloud GPU Batch OCR",
      category: "optimize",
      description: "Distributed GPU cluster OCR for massive 1000+ page archives (Cloud Enterprise only)",
      keywords: ["cloud ocr", "gpu ocr", "batch ocr", "heavy ocr", "enterprise ocr"],
      synonyms: ["cluster ocr"],
      supportedInputs: [],
      availabilityStatus: "UNAVAILABLE", // NEVER register unimplemented feature as available
      navigationRoute: "/pdf_tools/ocr",
      isProOnly: true,
    },
  ];

  /**
   * Returns all registered features.
   */
  public static getAllFeatures(): FeatureDefinition[] {
    return this.features;
  }

  /**
   * Returns only features that are actively available on the platform.
   */
  public static getAvailableFeatures(): FeatureDefinition[] {
    return this.features.filter((f) => f.availabilityStatus === "AVAILABLE");
  }

  private static readonly ID_ALIASES: Record<string, string> = {
    scan_to_pdf: "pdf_scan",
    ai_summarizer: "ai_pdf_summarizer",
    vault_local: "local_vault",
    vault_cloud: "cloud_vault",
    ppt_to_pdf: "powerpoint_to_pdf",
    pdf_to_ppt: "pdf_to_powerpoint",
    vertex_ai_chat: "ai_chat_assistant",
  };

  /**
   * Retrieves a specific feature definition by ID.
   */
  public static getFeatureById(id: string): FeatureDefinition | undefined {
    const resolvedId = this.ID_ALIASES[id] || id;
    return this.features.find((f) => f.id === resolvedId);
  }

  /**
   * Searches and filters features by search keyword, category, or availability status.
   */
  public static searchFeatures(options?: {
    query?: string;
    category?: string;
    status?: string;
  }): FeatureDefinition[] {
    let result = this.features;

    if (options?.status) {
      const targetStatus = options.status.toUpperCase();
      result = result.filter((f) => f.availabilityStatus === targetStatus);
    }

    if (options?.category) {
      const targetCategory = options.category.toLowerCase();
      result = result.filter((f) => f.category === targetCategory);
    }

    if (options?.query && options.query.trim().length > 0) {
      const q = options.query.toLowerCase().trim();
      result = result.filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          f.keywords.some((k) => k.toLowerCase().includes(q)) ||
          f.synonyms?.some((s) => s.toLowerCase().includes(q))
      );
    }

    return result;
  }
}
