# Vertex Docs Mobile — Smart Feature Recommendation Backend (Phase 1 Report)

**Date**: November 10, 2026  
**Status**: Completed & Verified (13/13 Phase 1 Tests Passed, 13/13 Regression Suites Passed)  
**Scope**: Backend Implementation (`vertex-docs-backend`)  
**Technology Stack**: Node.js, Express, TypeScript, PostgreSQL (Neon / PgBouncer), Prisma ORM, Ollama (`qwen2.5:1.5b`), JWT Authentication  

---

## 1. Executive Summary

Phase 1 of the **Smart Feature Recommendation Engine** for Vertex Docs Mobile has been successfully designed, implemented, and rigorously verified. The service acts as an intelligent assistant that analyzes natural-language user requests, detects user intent, and recommends the exact feature, required inputs, and direct Flutter navigation route.

### Key Capabilities Delivered:
- **Centralized Feature Registry**: 41 tools cataloged with strict availability flags (`AVAILABLE`, `COMING_SOON`, `UNAVAILABLE`) ensuring zero exposure of unimplemented features.
- **Deterministic Heuristic Intent Matcher**: High-precision tokenization, weighted keyword scoring, synonym matching, and context-aware boosts.
- **Multi-Step Workflow Generation**: Parses sequential prompts (e.g., *"scan receipts, merge them, compress the file, and protect with password"*) into ordered, executable workflows.
- **Ambiguity Detection**: Flags overly broad queries (e.g., *"edit file"* or *"change my pdf"*) with `needsClarification = true`, generates tailored clarification questions, and provides candidate alternatives.
- **Dual-Engine Architecture with Zero-Cost Fallback**: Probes for local Ollama (`qwen2.5:1.5b`) or cloud LLMs. If unavailable or offline, the engine falls back seamlessly to sub-10ms rule-based recommendations with zero user degradation.
- **Multi-Tenant Security & Persistence**: Full conversation history, message logging, and user feedback stored in PostgreSQL via Prisma with strict JWT tenant isolation.

---

## 2. Centralized Feature Registry

The feature registry (`src/modules/assistant/feature-registry.ts`) serves as the single source of truth for all tools available within Vertex Docs Mobile. Every entry defines the feature identity, category, human-readable name, description, keywords, synonyms, required inputs, availability status, and Flutter navigation route.

### Registered Feature Inventory

| ID | Feature Name | Category | Route | Status | Pro Only |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `pdf_merge` | Merge PDF | organize | `/pdf_tools/merge` | **AVAILABLE** | No |
| `pdf_split` | Split PDF | organize | `/pdf_tools/split` | **AVAILABLE** | No |
| `pdf_remove_pages` | Remove Pages | organize | `/pdf_tools/remove_pages` | **AVAILABLE** | No |
| `pdf_extract_pages` | Extract Pages | organize | `/pdf_tools/extract_pages` | **AVAILABLE** | No |
| `pdf_organize` | Organize PDF | organize | `/pdf_tools/organize` | **AVAILABLE** | No |
| `pdf_scan` | Scan to PDF | organize | `/pdf_tools/scan_to_pdf` | **AVAILABLE** | No |
| `pdf_compress` | Compress PDF | optimize | `/pdf_tools/compress` | **AVAILABLE** | No |
| `pdf_repair` | Repair PDF | optimize | `/pdf_tools/repair` | **AVAILABLE** | No |
| `pdf_ocr` | OCR PDF | optimize | `/pdf_tools/ocr` | **AVAILABLE** | No |
| `word_to_pdf` | Word to PDF | convert | `/pdf_tools/word_to_pdf` | **AVAILABLE** | No |
| `pdf_to_word` | PDF to Word | convert | `/pdf_tools/pdf_to_word` | **AVAILABLE** | No |
| `jpg_to_pdf` | JPG to PDF | convert | `/pdf_tools/jpg_to_pdf` | **AVAILABLE** | No |
| `pdf_to_jpg` | PDF to JPG | convert | `/pdf_tools/pdf_to_jpg` | **AVAILABLE** | No |
| `excel_to_pdf` | Excel to PDF | convert | `/pdf_tools/excel_to_pdf` | **AVAILABLE** | No |
| `pdf_to_excel` | PDF to Excel | convert | `/pdf_tools/pdf_to_excel` | **AVAILABLE** | No |
| `powerpoint_to_pdf` | PowerPoint to PDF | convert | `/pdf_tools/powerpoint_to_pdf` | **AVAILABLE** | No |
| `pdf_to_powerpoint` | PDF to PowerPoint | convert | `/pdf_tools/pdf_to_powerpoint` | **AVAILABLE** | No |
| `html_to_pdf` | HTML to PDF | convert | `/pdf_tools/html_to_pdf` | **AVAILABLE** | No |
| `pdf_to_pdfa` | PDF to PDF/A | convert | `/pdf_tools/pdf_to_pdfa` | **AVAILABLE** | No |
| `pdf_rotate` | Rotate PDF | edit | `/pdf_tools/rotate` | **AVAILABLE** | No |
| `pdf_page_numbers` | Page Numbers | edit | `/pdf_tools/page_numbers` | **AVAILABLE** | No |
| `pdf_watermark` | Watermark PDF | edit | `/pdf_tools/watermark` | **AVAILABLE** | No |
| `pdf_crop` | Crop PDF | edit | `/pdf_tools/crop` | **AVAILABLE** | No |
| `pdf_edit` | PDF Editor | edit | `/pdf_tools/edit` | **AVAILABLE** | No |
| `pdf_forms` | PDF Forms & AcroForms | edit | `/pdf_tools/forms` | **AVAILABLE** | No |
| `word_editor` | Word Document Editor | edit | `/editor/word` | **AVAILABLE** | No |
| `workflows` | Workflow Automation | edit | `/workflows` | **AVAILABLE** | No |
| `pdf_protect` | Protect PDF | security | `/pdf_tools/protect` | **AVAILABLE** | No |
| `pdf_unlock` | Unlock PDF | security | `/pdf_tools/unlock` | **AVAILABLE** | No |
| `pdf_sign` | Sign PDF | security | `/pdf_tools/sign` | **AVAILABLE** | No |
| `pdf_redact` | Redact PDF | security | `/pdf_tools/redact` | **AVAILABLE** | No |
| `pdf_compare` | Compare PDFs | security | `/pdf_tools/compare` | **AVAILABLE** | No |
| `ai_pdf_summarizer` | AI PDF Summarizer | ai | `/pdf_intelligence/summarize` | **AVAILABLE** | No |
| `pdf_translator` | PDF Translator | ai | `/pdf_intelligence/translate` | **AVAILABLE** | No |
| `pdf_to_markdown` | PDF to Markdown | ai | `/pdf_intelligence/markdown` | **AVAILABLE** | No |
| `ai_chat_assistant` | Vertex AI Assistant | ai | `/ai_chat` | **AVAILABLE** | No |
| `ai_document_history` | AI Document History | ai | `/pdf_intelligence/history` | **AVAILABLE** | No |
| `local_vault` | Local Vault Storage | storage | `/documents?filter=local` | **AVAILABLE** | No |
| `cloud_vault` | Cloud Vault Storage | storage | `/documents?filter=cloud` | **AVAILABLE** | No |
| `pro_subscription` | Vertex Docs Pro | general | `/subscription/upgrade` | **AVAILABLE** | No |
| `cloud_ocr_pipeline` | Cloud GPU Batch OCR | optimize | `/pdf_tools/ocr` | **UNAVAILABLE** | Yes |

> [!IMPORTANT]
> **Strict Implementation Guard**: Features marked as `UNAVAILABLE` (e.g., `cloud_ocr_pipeline`) are never returned as recommendations, preventing false feature advertising. Alias resolution (`scan_to_pdf` -> `pdf_scan`, `vault_local` -> `local_vault`, etc.) is handled seamlessly.

---

## 3. Architecture & Matching Engine

```
                             [ Mobile Client (Flutter) ]
                                          |
                                   JWT Authorized
                                          |
                             [ /api/assistant/chat ]
                                          |
                          +---------------+---------------+
                          |                               |
              [ IntentMatcherService ]            [ Database (Prisma) ]
                          |                       - assistant_conversations
       +------------------+------------------+    - assistant_messages
       |                  |                  |    - assistant_feedback
  [ Heuristic ]     [ Ambiguity ]     [ Workflow ]
  Weighted Rules    Detector          Parser
       |
  [ Fast AI Probe ] -> [ Ollama / OpenAI / Gemini ] (Optional refinement)
       |
  [ Recommendation Result ]
```

### 3.1 Confidence Scoring Algorithm
- **Exact Trigger Phrase Match**: +0.65 weighted score.
- **Tokenized Keyword Matches**: +0.15 per matched keyword up to +0.35.
- **Synonym & Tag Bonus**: +0.10.
- **Document Context Boost**: +0.20 to +0.25 if an active file (e.g., `.docx` file or >5MB PDF) aligns with the tool.
- **Score Normalization**: Scores are bounded to `[0.0, 0.98]`.
- **Thresholds**:
  - Score $\ge 0.70$: High confidence direct recommendation.
  - Score between $0.35$ and $0.69$: Recommendation with alternatives.
  - Score $< 0.35$: Handled as unknown non-document query (`confidence < 0.20`, `recommendedFeature: null`).

### 3.2 Multi-Step Workflow Parser
When a prompt contains sequencing indicators (e.g., *"then"*, *"after that"*, *"and then"*, commas, arrows) and mentions 2 or more distinct actions:
1. The parser identifies each target tool and preserves the user's requested order of execution.
2. The detected intent is assigned as `"multi_step_workflow"` with `0.94` confidence.
3. An ordered `workflowSteps` array is populated with `stepNumber`, `featureId`, `name`, `navigationRoute`, `description`, and `requiredInputs`.
4. The first tool is designated as the primary recommendation for immediate launch.

### 3.3 Ambiguity Detection
Broad, non-specific inputs (e.g., *"edit file"*, *"change my pdf"*, *"fix this document"*) are detected before guessing. The engine sets `needsClarification = true`, generates 4 targeted clarifying questions, and provides alternative candidate features.

### 3.4 Fast AI Reachability Probe
To ensure zero latency when local Ollama is not running, `AssistantService` implements a cached 400ms availability probe. When Ollama is offline or unconfigured, the system immediately returns the deterministic heuristic recommendation in under 10ms.

---

## 4. Database Schema & Multi-Tenancy

PostgreSQL migration `20261110124500_add_assistant_recommendation_tables` was applied cleanly:

```sql
-- assistant_conversations
CREATE TABLE "public"."assistant_conversations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'Feature Recommendation',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "assistant_conversations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assistant_conversations_user_id_fkey" FOREIGN KEY ("user_id") 
        REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- assistant_messages
CREATE TABLE "public"."assistant_messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "detected_intent" TEXT,
    "confidence" DOUBLE PRECISION,
    "recommended_feature_id" TEXT,
    "navigation_route" TEXT,
    "needs_clarification" BOOLEAN NOT NULL DEFAULT false,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assistant_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assistant_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") 
        REFERENCES "public"."assistant_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- assistant_feedback
CREATE TABLE "public"."assistant_feedback" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "message_id" TEXT,
    "rating" INTEGER NOT NULL DEFAULT 5,
    "helpful" BOOLEAN NOT NULL DEFAULT true,
    "comments" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assistant_feedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assistant_feedback_conversation_id_fkey" FOREIGN KEY ("conversation_id") 
        REFERENCES "public"."assistant_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
```

---

## 5. REST API Specifications

All endpoints are mounted at `/api/assistant` and strictly require the `Authorization: Bearer <accessToken>` header.

### 5.1 POST `/api/assistant/chat`
Analyzes a user request and returns feature recommendations.

**Request Body:**
```json
{
  "message": "I want to scan receipts, merge them together, compress the file, and protect it with a password",
  "conversationId": "ade8ba87-1cf4-4c3c-9488-a09e8e9f861b",
  "documentContext": {
    "fileName": "tax_2026.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 12582912
  }
}
```

**Response (HTTP 200 OK):**
```json
{
  "success": true,
  "data": {
    "conversationId": "ade8ba87-1cf4-4c3c-9488-a09e8e9f861b",
    "message": "I want to scan receipts, merge them together, compress the file, and protect it with a password",
    "detectedIntent": "multi_step_workflow",
    "confidence": 0.94,
    "recommendedFeature": {
      "id": "pdf_scan",
      "name": "Scan to PDF",
      "category": "organize",
      "navigationRoute": "/pdf_tools/scan_to_pdf",
      "availabilityStatus": "AVAILABLE"
    },
    "alternativeFeatures": [
      { "id": "pdf_merge", "name": "Merge PDF", "navigationRoute": "/pdf_tools/merge" },
      { "id": "pdf_compress", "name": "Compress PDF", "navigationRoute": "/pdf_tools/compress" },
      { "id": "pdf_protect", "name": "Protect PDF", "navigationRoute": "/pdf_tools/protect" }
    ],
    "explanation": "I've prepared a 4-step workflow for you:\n**Step 1**: Scan to PDF -> **Step 2**: Merge PDF -> **Step 3**: Compress PDF -> **Step 4**: Protect PDF\n\nYou can start immediately with **Scan to PDF**!",
    "navigationRoute": "/pdf_tools/scan_to_pdf",
    "workflowSteps": [
      {
        "stepNumber": 1,
        "featureId": "pdf_scan",
        "name": "Scan to PDF",
        "navigationRoute": "/pdf_tools/scan_to_pdf",
        "description": "Capture camera photos or gallery images into a clean multi-page PDF"
      },
      {
        "stepNumber": 2,
        "featureId": "pdf_merge",
        "name": "Merge PDF",
        "navigationRoute": "/pdf_tools/merge",
        "description": "Combine multiple PDF files into one consolidated document"
      },
      {
        "stepNumber": 3,
        "featureId": "pdf_compress",
        "name": "Compress PDF",
        "navigationRoute": "/pdf_tools/compress",
        "description": "Optimize streams and reduce file size"
      },
      {
        "stepNumber": 4,
        "featureId": "pdf_protect",
        "name": "Protect PDF",
        "navigationRoute": "/pdf_tools/protect",
        "description": "Encrypt PDF with standard AES-256 password protection"
      }
    ],
    "needsClarification": false
  }
}
```

### 5.2 GET `/api/assistant/features`
Retrieves registered features with optional query filtering (`?query=...&category=...&status=...`).

### 5.3 GET `/api/assistant/conversations`
Retrieves chronological assistant conversations for the authenticated user with last message preview and message count.

### 5.4 GET `/api/assistant/conversations/:id`
Retrieves a specific conversation and all messages with verified multi-tenant ownership.

### 5.5 DELETE `/api/assistant/conversations/:id`
Permanently deletes a conversation and cascades message/feedback cleanup.

### 5.6 POST `/api/assistant/feedback`
Submits user rating (`1` to `5`), `helpful` boolean, and optional feedback comment.

---

## 6. Verification & Automated Test Results

An integration test suite (`src/tests/assistant-recommendations.test.ts`) was executed against the live PostgreSQL database and Express server.

### Phase 1 Test Execution Log

| # | Scenario | Input | Recommended Feature | Route | Result |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | PDF Compression | *"My PDF file is too big (over 15MB)..."* | `pdf_compress` | `/pdf_tools/compress` | **PASS** |
| **2** | PDF Merge | *"How can I combine multiple PDF contracts..."* | `pdf_merge` | `/pdf_tools/merge` | **PASS** |
| **3** | Word to PDF | *"Convert my docx file to pdf"* | `word_to_pdf` | `/pdf_tools/word_to_pdf` | **PASS** |
| **4** | AI Summarization | *"Give me a concise summary and key bullet points..."* | `ai_pdf_summarizer` | `/pdf_intelligence/summarize` | **PASS** |
| **5** | Translation | *"I need to translate this German technical manual..."* | `pdf_translator` | `/pdf_intelligence/translate` | **PASS** |
| **6** | Local Vault | *"Keep my confidential files private on my phone..."* | `local_vault` | `/documents?filter=local` | **PASS** |
| **7** | Cloud Vault | *"How do I backup and sync my documents to cloud S3..."* | `cloud_vault` | `/documents?filter=cloud` | **PASS** |
| **8** | Unknown Request | *"Can you give me a recipe for chocolate cake..."* | `null` (Confidence: 0.0) | `""` | **PASS** |
| **9** | Ambiguity Handling | *"edit file"* | `needsClarification: true` (4 questions) | `/pdf_tools/edit` | **PASS** |
| **10** | Multi-Step Workflow | *"scan receipts, merge, compress, protect"* | `pdf_scan` (4 steps generated) | `/pdf_tools/scan_to_pdf` | **PASS** |
| **11** | Security Rejection | Invalid/missing JWT token | HTTP 401 Unauthorized | N/A | **PASS** |
| **12** | Multi-Tenancy Isolation | Cross-user conversation reads & deletes | HTTP 404 Not Found | N/A | **PASS** |
| **13** | Registry Integrity | Check `cloud_ocr_pipeline` availability | `availabilityStatus: UNAVAILABLE` | N/A | **PASS** |

**Summary**: 13/13 Passed (100%).  
**Regression Suites**: All 13 previous backend suites (`npm test`) passed with 0 regressions.

---

## 7. Next Steps: Phase 2 (Flutter Mobile Integration)

With the backend fully tested and validated, the foundation is set for Phase 2:
1. Implement Flutter `AssistantRecommendationService` and API client.
2. Build the animated Assistant Card widget on the Vertex Docs Home Dashboard.
3. Connect direct 1-tap navigation routes to launch the recommended mobile tool with active document context.
4. Render interactive multi-step workflow stepper bottom sheets for complex sequences.
