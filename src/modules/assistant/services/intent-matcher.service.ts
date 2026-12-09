import { FeatureRegistry } from "../feature-registry";
import {
  DocumentContext,
  FeatureDefinition,
  RecommendationResult,
  WorkflowStepDefinition,
} from "../types/assistant.types";

interface IntentRule {
  intent: string;
  featureId: string;
  triggerPhrases: string[];
  keywords: string[];
  weight: number;
}

export class IntentMatcherService {
  private static readonly INTENT_RULES: IntentRule[] = [
    // Optimize / Size
    {
      intent: "compress_pdf",
      featureId: "pdf_compress",
      triggerPhrases: [
        "compress",
        "reduce size",
        "smaller size",
        "too big",
        "shrink file",
        "decrease size",
        "file too large",
        "reduce mb",
        "compress my pdf",
        "optimize pdf",
        "make it smaller",
        "reduce pdf size",
      ],
      keywords: ["compress", "size", "shrink", "reduce", "large", "big", "mb", "optimize", "downsize"],
      weight: 1.0,
    },
    // Organize / Combine
    {
      intent: "merge_pdf",
      featureId: "pdf_merge",
      triggerPhrases: [
        "merge",
        "combine",
        "join pdf",
        "concatenate",
        "stitch together",
        "unite files",
        "bundle documents",
        "merge pdfs",
        "combine multiple pdfs",
        "join files",
        "consolidate",
      ],
      keywords: ["merge", "combine", "join", "stitch", "bundle", "concatenate", "unite", "together", "consolidate"],
      weight: 1.0,
    },
    // Organize / Split
    {
      intent: "split_pdf",
      featureId: "pdf_split",
      triggerPhrases: [
        "split pdf",
        "divide pdf",
        "separate pages",
        "break apart",
        "cut pages",
        "split document",
      ],
      keywords: ["split", "divide", "separate", "cut", "break", "burst"],
      weight: 0.95,
    },
    // Scan
    {
      intent: "scan_to_pdf",
      featureId: "pdf_scan",
      triggerPhrases: [
        "scan",
        "scan document",
        "scan receipts",
        "camera scan",
        "capture paper",
        "take photo of document",
        "scan to pdf",
      ],
      keywords: ["scan", "camera", "receipt", "receipts", "paper", "photo", "scanner"],
      weight: 1.0,
    },
    // Conversion - Word to PDF
    {
      intent: "convert_word_to_pdf",
      featureId: "word_to_pdf",
      triggerPhrases: [
        "word to pdf",
        "convert word to pdf",
        "docx to pdf",
        "doc to pdf",
        "turn word document into a pdf",
        "convert my docx file to pdf",
        "convert word file",
        "word document to pdf",
      ],
      keywords: ["word", "docx", "doc"],
      weight: 1.1,
    },
    // Conversion - PDF to Word
    {
      intent: "convert_pdf_to_word",
      featureId: "pdf_to_word",
      triggerPhrases: [
        "pdf to word",
        "convert pdf to word",
        "pdf to docx",
        "pdf to doc",
        "turn pdf into word",
      ],
      keywords: ["pdf to word", "docx", "editable word"],
      weight: 1.0,
    },
    // Conversion - Image to PDF
    {
      intent: "convert_jpg_to_pdf",
      featureId: "jpg_to_pdf",
      triggerPhrases: [
        "jpg to pdf",
        "jpeg to pdf",
        "png to pdf",
        "image to pdf",
        "convert picture to pdf",
        "photos to pdf",
      ],
      keywords: ["jpg", "jpeg", "png", "image", "photo", "picture"],
      weight: 0.95,
    },
    // Security - Protect
    {
      intent: "protect_pdf",
      featureId: "pdf_protect",
      triggerPhrases: [
        "protect",
        "encrypt",
        "password",
        "lock pdf",
        "secure pdf",
        "add password",
        "protect with a password",
        "aes-256",
        "set password",
      ],
      keywords: ["protect", "encrypt", "password", "lock", "secure", "aes", "encryption"],
      weight: 1.0,
    },
    // Security - Unlock
    {
      intent: "unlock_pdf",
      featureId: "pdf_unlock",
      triggerPhrases: [
        "unlock",
        "remove password",
        "decrypt pdf",
        "unprotect",
        "take off password",
      ],
      keywords: ["unlock", "decrypt", "unprotect", "remove password"],
      weight: 0.95,
    },
    // Security - Sign
    {
      intent: "sign_pdf",
      featureId: "pdf_sign",
      triggerPhrases: [
        "sign",
        "sign document",
        "add signature",
        "e-sign",
        "digital signature",
        "sign contract",
      ],
      keywords: ["sign", "signature", "e-sign", "autograph", "contract"],
      weight: 1.0,
    },
    // Security - Redact
    {
      intent: "redact_pdf",
      featureId: "pdf_redact",
      triggerPhrases: [
        "redact",
        "black out",
        "censor",
        "hide sensitive",
        "mask text",
        "sanitize",
        "remove pii",
      ],
      keywords: ["redact", "censor", "mask", "pii", "sensitive", "blackout"],
      weight: 1.0,
    },
    // Security - Compare
    {
      intent: "compare_pdf",
      featureId: "pdf_compare",
      triggerPhrases: [
        "compare",
        "diff pdf",
        "compare two pdfs",
        "find differences",
        "version comparison",
      ],
      keywords: ["compare", "diff", "differences", "comparison"],
      weight: 0.95,
    },
    // AI - Summarizer
    {
      intent: "summarize_document",
      featureId: "ai_pdf_summarizer",
      triggerPhrases: [
        "summarize",
        "summary",
        "tldr",
        "key points",
        "brief overview",
        "executive summary",
        "give me a summary",
        "summarize this document",
        "recap",
        "bullet points of this file",
      ],
      keywords: ["summarize", "summary", "tldr", "brief", "points", "synopsis", "recap", "overview"],
      weight: 1.05,
    },
    // AI - Translator
    {
      intent: "translate_document",
      featureId: "pdf_translator",
      triggerPhrases: [
        "translate",
        "translation",
        "translate this pdf",
        "translate to spanish",
        "convert to english",
        "language translation",
        "translate into",
        "foreign language",
      ],
      keywords: ["translate", "translation", "spanish", "french", "german", "hindi", "language", "multilingual"],
      weight: 1.05,
    },
    // AI - Markdown
    {
      intent: "convert_to_markdown",
      featureId: "pdf_to_markdown",
      triggerPhrases: [
        "to markdown",
        "convert to md",
        "extract markdown",
        "pdf to markdown",
      ],
      keywords: ["markdown", "md", "formatting"],
      weight: 0.95,
    },
    // Storage - Local Vault
    {
      intent: "access_local_vault",
      featureId: "local_vault",
      triggerPhrases: [
        "local vault",
        "keep files private",
        "device only",
        "offline storage",
        "no cloud",
        "confidential files private on my phone",
        "without uploading to cloud",
        "store locally",
        "phone only",
        "offline files",
      ],
      keywords: ["local", "offline", "private", "device", "phone", "confidential", "sandbox", "unconnected"],
      weight: 1.05,
    },
    // Storage - Cloud Vault
    {
      intent: "access_cloud_vault",
      featureId: "cloud_vault",
      triggerPhrases: [
        "cloud vault",
        "sync to cloud",
        "cloud s3",
        "backup files",
        "sync documents",
        "backup across devices",
        "upload to cloud",
        "cloud storage",
        "remote backup",
      ],
      keywords: ["cloud", "sync", "backup", "s3", "devices", "remote", "storage quota"],
      weight: 1.05,
    },
    // Editor / Annotate
    {
      intent: "edit_pdf",
      featureId: "pdf_edit",
      triggerPhrases: [
        "annotate pdf",
        "add text to pdf",
        "draw on pdf",
        "highlight pdf",
        "markup pdf",
        "pdf editor",
      ],
      keywords: ["annotate", "draw", "highlight", "markup", "paint", "pen"],
      weight: 0.9,
    },
    // Subscription / Upgrade
    {
      intent: "pro_upgrade",
      featureId: "pro_subscription",
      triggerPhrases: [
        "upgrade to pro",
        "pro subscription",
        "pricing plans",
        "buy vertex docs pro",
        "unlimited cloud storage",
        "razorpay subscription",
      ],
      keywords: ["pro", "upgrade", "subscription", "price", "pricing", "plan", "buy", "purchase"],
      weight: 0.95,
    },
  ];

  /**
   * Ambiguous phrase triggers that should prompt for clarification rather than
   * guessing prematurely.
   */
  private static readonly AMBIGUOUS_PATTERNS = [
    /\b(edit\s+(?:file|document|pdf|this))\b/i,
    /\b(change\s+(?:my\s+)?(?:pdf|file|document))\b/i,
    /\b(modify\s+(?:my\s+)?(?:document|pdf|file))\b/i,
    /\b(fix\s+(?:this\s+)?(?:document|pdf|file))\b/i,
    /\b(do\s+something\s+with\s+(?:my\s+)?(?:pdf|document))\b/i,
    /\b(update\s+(?:my\s+)?(?:pdf|document))\b/i,
    /\b(make\s+changes\s+to\s+(?:my\s+)?(?:pdf|document))\b/i,
    /^(edit|modify|fix|change|process\s+file)$/i,
  ];

  /**
   * Main matching logic: parses natural language, checks multi-step workflows,
   * detects ambiguity, calculates confidence, and returns formatted recommendations.
   */
  public static matchIntent(
    userMessage: string,
    conversationId: string,
    documentContext?: DocumentContext
  ): RecommendationResult {
    const raw = userMessage.trim();
    const normalized = raw.toLowerCase();

    // 1. Check for Multi-step Workflow
    const workflowMatch = this.detectWorkflow(normalized, raw);
    if (workflowMatch) {
      return {
        conversationId,
        message: raw,
        detectedIntent: "multi_step_workflow",
        confidence: 0.94,
        recommendedFeature: workflowMatch.firstFeature,
        alternativeFeatures: workflowMatch.otherFeatures,
        explanation: workflowMatch.explanation,
        requiredInputs: workflowMatch.firstFeature.supportedInputs,
        navigationRoute: workflowMatch.firstFeature.navigationRoute,
        workflowSteps: workflowMatch.steps,
        needsClarification: false,
      };
    }

    // 2. Check for Ambiguity
    if (this.isAmbiguous(normalized)) {
      const candidates = [
        FeatureRegistry.getFeatureById("pdf_edit"),
        FeatureRegistry.getFeatureById("pdf_organize"),
        FeatureRegistry.getFeatureById("pdf_to_word"),
        FeatureRegistry.getFeatureById("pdf_compress"),
      ].filter((f): f is FeatureDefinition => !!f && f.availabilityStatus === "AVAILABLE");

      return {
        conversationId,
        message: raw,
        detectedIntent: "ambiguous_request",
        confidence: 0.45,
        recommendedFeature: candidates[0] || null,
        alternativeFeatures: candidates.slice(1),
        explanation:
          "Your request is a bit general. Vertex Docs offers several specialized tools to modify and improve documents. Please choose what you would like to accomplish:",
        requiredInputs: candidates[0]?.supportedInputs || [],
        navigationRoute: candidates[0]?.navigationRoute || "/pdf_tools",
        workflowSteps: [],
        needsClarification: true,
        clarificationQuestions: [
          "Do you want to edit text, images, or drawings in the PDF Editor?",
          "Do you need to reorganize, delete, or extract specific pages?",
          "Are you looking to convert this PDF into an editable Word document?",
          "Or would you prefer to compress the document to reduce its file size?",
        ],
      };
    }

    // 3. Score against individual intent rules
    let bestMatch: {
      rule: IntentRule;
      feature: FeatureDefinition;
      score: number;
      matchedPhrase?: string;
    } | null = null;

    const allScores: { feature: FeatureDefinition; score: number }[] = [];

    for (const rule of this.INTENT_RULES) {
      const feature = FeatureRegistry.getFeatureById(rule.featureId);
      // Strictly ignore unavailable features
      if (!feature || feature.availabilityStatus !== "AVAILABLE") {
        continue;
      }

      let score = 0;
      let matchedPhrase: string | undefined;

      // Exact trigger phrase match
      for (const phrase of rule.triggerPhrases) {
        if (normalized.includes(phrase)) {
          score += 0.65 * rule.weight;
          matchedPhrase = phrase;
          break;
        }
      }

      // Keyword match
      let keywordHits = 0;
      for (const kw of rule.keywords) {
        const regex = new RegExp(`\\b${kw}\\b`, "i");
        if (regex.test(normalized)) {
          keywordHits++;
        }
      }

      if (keywordHits > 0) {
        score += Math.min(0.35, keywordHits * 0.15) * rule.weight;
      }

      // Feature keywords & synonyms bonus
      for (const kw of feature.keywords) {
        if (normalized.includes(kw.toLowerCase())) {
          score += 0.1;
          break;
        }
      }

      // Context boost
      if (documentContext) {
        score += this.calculateContextBoost(rule.featureId, documentContext);
      }

      // Cap at 0.98
      score = Math.min(0.98, score);

      if (score > 0.25) {
        allScores.push({ feature, score });
      }

      if (!bestMatch || score > bestMatch.score) {
        bestMatch = { rule, feature, score, matchedPhrase };
      }
    }

    // 4. Handle Low Confidence / Unknown Requests
    if (!bestMatch || bestMatch.score < 0.35) {
      return {
        conversationId,
        message: raw,
        detectedIntent: "unknown_intent",
        confidence: bestMatch ? Math.round(bestMatch.score * 100) / 100 : 0.1,
        recommendedFeature: null,
        alternativeFeatures: [],
        explanation:
          "I couldn't find a matching Vertex Docs tool for your request. Vertex Docs specializes in PDF tools (compress, merge, split, protect, sign), file conversions (Word, Excel, JPG), AI insights (summarizer, translator), and secure local/cloud vault storage. How can I assist you with your files?",
        requiredInputs: [],
        navigationRoute: "",
        workflowSteps: [],
        needsClarification: false,
      };
    }

    // 5. Build Alternatives & Final Recommendation
    const alternatives = allScores
      .filter((s) => s.feature.id !== bestMatch!.feature.id)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((s) => s.feature);

    const explanation = this.generateExplanation(
      bestMatch.feature,
      bestMatch.rule.intent,
      documentContext
    );

    return {
      conversationId,
      message: raw,
      detectedIntent: bestMatch.rule.intent,
      confidence: Math.round(bestMatch.score * 100) / 100,
      recommendedFeature: bestMatch.feature,
      alternativeFeatures: alternatives,
      explanation,
      requiredInputs: bestMatch.feature.supportedInputs,
      navigationRoute: bestMatch.feature.navigationRoute,
      workflowSteps: [],
      needsClarification: false,
    };
  }

  /**
   * Detects multi-step workflows like "scan, merge, compress, protect"
   */
  private static detectWorkflow(
    normalized: string,
    rawText: string
  ): {
    steps: WorkflowStepDefinition[];
    firstFeature: FeatureDefinition;
    otherFeatures: FeatureDefinition[];
    explanation: string;
  } | null {
    // Check for sequence indicator words or lists of actions
    const hasSequenceClues =
      /\b(?:then|and then|after that|next|followed by|first|second|finally)\b/i.test(
        normalized
      ) ||
      normalized.includes(",") ||
      normalized.includes("->");

    // Ordered list of candidate action patterns
    const actionDetectors: {
      id: string;
      matcher: RegExp;
    }[] = [
      { id: "pdf_scan", matcher: /\b(?:scan|capture paper|scan receipts)\b/i },
      { id: "word_to_pdf", matcher: /\b(?:word to pdf|docx to pdf|convert word)\b/i },
      { id: "pdf_merge", matcher: /\b(?:merge|combine|join|stitch)\b/i },
      { id: "pdf_organize", matcher: /\b(?:organize|reorder pages)\b/i },
      { id: "pdf_compress", matcher: /\b(?:compress|reduce size|shrink)\b/i },
      { id: "pdf_watermark", matcher: /\b(?:watermark|add watermark)\b/i },
      { id: "pdf_protect", matcher: /\b(?:protect|password|encrypt|lock)\b/i },
      { id: "pdf_sign", matcher: /\b(?:sign|e-sign|signature)\b/i },
      { id: "ai_pdf_summarizer", matcher: /\b(?:summarize|summary|tldr)\b/i },
      { id: "cloud_vault", matcher: /\b(?:cloud|backup|sync to s3)\b/i },
    ];

    // Find all matches with their index in the string to preserve user order
    const hits: { featureId: string; index: number }[] = [];
    for (const detector of actionDetectors) {
      const match = detector.matcher.exec(normalized);
      if (match) {
        hits.push({ featureId: detector.id, index: match.index });
      }
    }

    // Sort by order of appearance in user prompt
    hits.sort((a, b) => a.index - b.index);

    // Filter duplicates
    const uniqueIds = Array.from(new Set(hits.map((h) => h.featureId)));

    // Must have at least 2 distinct tools and sequence clue or 3 tools
    if (uniqueIds.length < 2) {
      return null;
    }
    if (uniqueIds.length === 2 && !hasSequenceClues) {
      return null;
    }

    const steps: WorkflowStepDefinition[] = [];
    let stepNum = 1;

    for (const featureId of uniqueIds) {
      const feature = FeatureRegistry.getFeatureById(featureId);
      if (!feature || feature.availabilityStatus !== "AVAILABLE") continue;

      steps.push({
        stepNumber: stepNum++,
        featureId: feature.id,
        name: feature.name,
        navigationRoute: feature.navigationRoute,
        description: feature.description,
        requiredInputs: feature.supportedInputs,
      });
    }

    if (steps.length < 2) {
      return null;
    }

    const firstFeature = FeatureRegistry.getFeatureById(steps[0].featureId)!;
    const otherFeatures = steps
      .slice(1)
      .map((s) => FeatureRegistry.getFeatureById(s.featureId)!)
      .filter(Boolean);

    const stepSummary = steps
      .map((s) => `**Step ${s.stepNumber}**: ${s.name}`)
      .join(" -> ");

    const explanation = `I've prepared a ${steps.length}-step workflow for you:\n${stepSummary}\n\nYou can start immediately with **${firstFeature.name}**!`;

    return {
      steps,
      firstFeature,
      otherFeatures,
      explanation,
    };
  }

  /**
   * Evaluates whether a query is ambiguous.
   */
  private static isAmbiguous(normalized: string): boolean {
    // If the message is very short (< 35 chars) and matches an ambiguous pattern
    if (normalized.length <= 40) {
      for (const pattern of this.AMBIGUOUS_PATTERNS) {
        if (pattern.test(normalized)) {
          return true;
        }
      }
    }

    const tokens = normalized.split(/\s+/).filter(Boolean);
    if (tokens.length <= 3) {
      if (
        (tokens.includes("edit") || tokens.includes("change") || tokens.includes("fix")) &&
        (tokens.includes("file") || tokens.includes("pdf") || tokens.includes("document"))
      ) {
        return true;
      }
    }

    return false;
  }

  /**
   * Applies boost if active document context aligns with tool.
   */
  private static calculateContextBoost(
    featureId: string,
    context: DocumentContext
  ): number {
    let boost = 0;
    const name = context.fileName?.toLowerCase() || "";
    const mime = context.mimeType?.toLowerCase() || "";

    if (featureId === "word_to_pdf") {
      if (name.endsWith(".docx") || name.endsWith(".doc") || mime.includes("word")) {
        boost += 0.25;
      }
    } else if (featureId === "pdf_compress") {
      if (context.sizeBytes && context.sizeBytes > 5 * 1024 * 1024) {
        boost += 0.2;
      }
    } else if (featureId === "jpg_to_pdf") {
      if (name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".png") || mime.includes("image")) {
        boost += 0.25;
      }
    }

    return boost;
  }

  /**
   * Generates a descriptive explanation for the recommendation.
   */
  private static generateExplanation(
    feature: FeatureDefinition,
    intent: string,
    context?: DocumentContext
  ): string {
    const contextNote = context?.fileName
      ? ` for **${context.fileName}**`
      : "";

    switch (intent) {
      case "compress_pdf":
        return `I recommend using **${feature.name}**${contextNote}. This tool reduces document file size using advanced stream compression while preserving sharp text and image quality for email and uploads.`;

      case "merge_pdf":
        return `I recommend using **${feature.name}**. You can select multiple PDF files, reorder pages intuitively, and combine them into a single consolidated document.`;

      case "convert_word_to_pdf":
        return `I recommend **${feature.name}**${contextNote}. It transforms Microsoft Word documents (.docx, .doc) into high-fidelity, standardized PDF files.`;

      case "summarize_document":
        return `I recommend **${feature.name}**${contextNote}. Our local AI engine analyzes the content and extracts key bullet points, executive summaries, and action items in seconds.`;

      case "translate_document":
        return `I recommend **${feature.name}**${contextNote}. It provides multilingual translation across 50+ languages while preserving original document layout and formatting.`;

      case "access_local_vault":
        return `I recommend **${feature.name}**. It keeps your sensitive files in a sandboxed, hardware-isolated on-device folder. Documents are never transmitted over the internet or uploaded to any cloud server.`;

      case "access_cloud_vault":
        return `I recommend **${feature.name}**. Securely synchronize your documents to encrypted AWS S3 storage with automatic backup and cross-device access.`;

      default:
        return `I recommend **${feature.name}**${contextNote}. ${feature.description}.`;
    }
  }
}
