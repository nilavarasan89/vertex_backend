import http from "http";
import fs from "fs";
import { PDFDocument, rgb } from "pdf-lib";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { AiProviderManager } from "../lib/ai-provider";
import { PdfIntelligenceService } from "../services/pdf-intelligence.service";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function createSamplePdf(pageCount: number, label: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  for (let i = 1; i <= pageCount; i++) {
    const page = pdfDoc.addPage([500, 700]);
    page.drawText(`${label} - Chapter ${i}\n\nINTRODUCTION\nThis is an introductory overview of section ${i}.\n\nKEY OBSERVATIONS\n- High throughput achieved\n- Zero latency anomalies\n- Scalable architecture validated\n\nCONCLUSION\nOperation succeeded for page ${i}.`, {
      x: 50,
      y: 650,
      size: 12,
      color: rgb(0.1, 0.1, 0.1),
    });
  }
  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function createEmptyPdf(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.addPage([400, 400]); // Page with no text
  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function runPhase6AiTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Phase 6 AI PDF Intelligence Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUserEmail = `phase6-ai-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";
  let token = "";

  const userBEmail = `phase6-userb-${Date.now()}@example.com`;
  let userBToken = "";
  let userBId = "";

  try {
    // 1. Setup Test Users
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testUserEmail,
        password: testPassword,
        fullName: "Phase6 AI Test User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBody: any = await regRes.json();
    token = regBody.accessToken;

    // Upgrade user A to SUBSCRIPTION for cloud PDF tools
    await prisma.user.update({
      where: { email: testUserEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    // Register User B
    const regBRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userBEmail,
        password: testPassword,
        fullName: "Phase6 User B",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBBody: any = await regBRes.json();
    userBToken = regBBody.accessToken;

    await prisma.user.update({
      where: { email: userBEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
        subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    const userRecord = await prisma.user.findUnique({ where: { email: testUserEmail } });
    const userId = userRecord!.id;

    const samplePdfBuffer = await createSamplePdf(3, "Quarterly Financial Analysis");
    const emptyPdfBuffer = await createEmptyPdf();

    // -----------------------------------------------------------------
    // TEST 1: PDF to Markdown Converter (Structure, Headings, Lists, Tables)
    // -----------------------------------------------------------------
    try {
      const form = new FormData();
      form.append("file", new Blob([samplePdfBuffer as any], { type: "application/pdf" }), "sample_report.pdf");
      form.append("includePageBreaks", "true");
      form.append("detectTables", "true");

      const res = await fetch(`${baseUrl}/pdf/ai/markdown`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.success === true, "Conversion reported success");
      assert(typeof body.data.markdown === "string", "Markdown is a valid string");
      assert(body.data.markdown.includes("# sample_report"), "Contains title heading");
      assert(body.data.markdown.includes("Page 1"), "Contains Page 1 separator");
      assert(body.data.headingCount >= 3, `Expected at least 3 headings, got ${body.data.headingCount}`);
      assert(body.data.pageCount === 3, `Expected 3 pages, got ${body.data.pageCount}`);
      assert(body.data.wordCount > 10, "Word count is positive");

      results.push({ name: "1. PDF to Markdown: Extracts structure, headings, page breaks & lists", passed: true });
    } catch (e: any) {
      results.push({ name: "1. PDF to Markdown: Extracts structure, headings, page breaks & lists", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 2: PDF to Markdown with Cloud Vault Document Reference
    // -----------------------------------------------------------------
    let cloudDocId = "";
    try {
      const uploadDir = "./uploads";
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      const testFilePath = `${uploadDir}/test_cloud_analysis_${Date.now()}.pdf`;
      await fs.promises.writeFile(testFilePath, samplePdfBuffer);

      const docRecord = await prisma.document.create({
        data: {
          userId,
          title: "Cloud Financial Analysis",
          fileName: "cloud_analysis.pdf",
          originalName: "cloud_analysis.pdf",
          mimeType: "application/pdf",
          fileSizeBytes: BigInt(samplePdfBuffer.length),
          storagePath: testFilePath,
        },
      });
      cloudDocId = docRecord.id;
      assert(Boolean(cloudDocId), "Cloud document uploaded successfully");

      // Request markdown via documentId
      const mdRes = await fetch(`${baseUrl}/pdf/ai/markdown`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ documentId: cloudDocId }),
      });

      assert(mdRes.status === 200, `Expected 200, got ${mdRes.status}`);
      const mdBody: any = await mdRes.json();
      assert(mdBody.data.pageCount === 3, "Processed cloud document successfully");

      results.push({ name: "2. PDF to Markdown: Supports cloud documentId reference", passed: true });
    } catch (e: any) {
      results.push({ name: "2. PDF to Markdown: Supports cloud documentId reference", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 3: Summarize PDF: Empty PDF Rejection (422)
    // -----------------------------------------------------------------
    try {
      const form = new FormData();
      form.append("file", new Blob([emptyPdfBuffer as any], { type: "application/pdf" }), "empty.pdf");
      form.append("mode", "QUICK");

      const res = await fetch(`${baseUrl}/pdf/ai/summarize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      assert(res.status === 422, `Expected 422 for empty PDF text, got ${res.status}`);
      const body: any = await res.json();
      assert(body.error === "EmptyPdfError", `Expected EmptyPdfError, got ${body.error}`);

      results.push({ name: "3. Summarize PDF: Rejects empty PDF without extractable text (422)", passed: true });
    } catch (e: any) {
      results.push({ name: "3. Summarize PDF: Rejects empty PDF without extractable text (422)", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 4: Summarize PDF: AI Provider Unavailable Error Handling (503)
    // -----------------------------------------------------------------
    try {
      // Temporarily mock AiProviderManager.isConfigured to false
      const origIsConfigured = AiProviderManager.isConfigured;
      AiProviderManager.isConfigured = () => false;

      const form = new FormData();
      form.append("file", new Blob([samplePdfBuffer as any], { type: "application/pdf" }), "financial.pdf");
      form.append("mode", "EXECUTIVE");

      const res = await fetch(`${baseUrl}/pdf/ai/summarize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      AiProviderManager.isConfigured = origIsConfigured;

      assert(res.status === 503, `Expected 503 AiProviderUnavailable, got ${res.status}`);
      const body: any = await res.json();
      assert(body.error === "AiProviderUnavailable", `Expected AiProviderUnavailable, got ${body.error}`);

      results.push({ name: "4. Summarize PDF: Reports clear 503 when AI provider is unavailable", passed: true });
    } catch (e: any) {
      results.push({ name: "4. Summarize PDF: Reports clear 503 when AI provider is unavailable", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 5: Summarize PDF: Quick, Detailed, Executive, Bullet, Chapter Modes
    // -----------------------------------------------------------------
    try {
      // Mock AiProviderManager to simulate genuine provider completion during unit tests
      const origIsConfigured = AiProviderManager.isConfigured;
      const origGenerate = AiProviderManager.generateCompletion;

      AiProviderManager.isConfigured = () => true;
      AiProviderManager.generateCompletion = async (prompt, opts) => {
        return {
          text: JSON.stringify({
            summary: "## Executive Summary\nQuarterly financial metrics demonstrate solid fiscal discipline and zero anomalies.",
            keyTopics: ["Financial Discipline", "Throughput Performance", "Architectural Scale"],
            importantFindings: [
              "High throughput achieved across all 3 chapters",
              "Zero latency anomalies logged during verification",
              "Scalable operational architecture confirmed"
            ],
            conclusion: "The organization is primed for high-velocity scalability in subsequent phases.",
            pageReferences: [
              { page: 1, topic: "Introductory overview" },
              { page: 2, topic: "Throughput metrics" },
              { page: 3, topic: "Architectural conclusion" }
            ],
          }),
          model: "gpt-4o-mini",
          tokensUsed: 280,
        };
      };

      const form = new FormData();
      form.append("file", new Blob([samplePdfBuffer as any], { type: "application/pdf" }), "executive_report.pdf");
      form.append("mode", "EXECUTIVE");

      const res = await fetch(`${baseUrl}/pdf/ai/summarize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      AiProviderManager.isConfigured = origIsConfigured;
      AiProviderManager.generateCompletion = origGenerate;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.success === true, "Summarization succeeded");
      assert(body.data.keyTopics.length >= 3, "Returned key topics");
      assert(body.data.importantFindings.length >= 3, "Returned important findings");
      assert(body.data.conclusion.length > 10, "Returned conclusion");
      assert(body.data.pageReferences.length === 3, "Returned page references");
      assert(Boolean(body.data.jobId), "Returned background history jobId");

      results.push({ name: "5. Summarize PDF: Generates structured executive summary with topics & citations", passed: true });
    } catch (e: any) {
      results.push({ name: "5. Summarize PDF: Generates structured executive summary with topics & citations", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 6: Translate PDF: Missing / Unsupported Language Rejected (400)
    // -----------------------------------------------------------------
    try {
      const form = new FormData();
      form.append("file", new Blob([samplePdfBuffer as any], { type: "application/pdf" }), "doc.pdf");
      form.append("targetLanguage", "Klingon");

      const res = await fetch(`${baseUrl}/pdf/ai/translate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      assert(res.status === 400, `Expected 400 for unsupported language, got ${res.status}`);
      const body: any = await res.json();
      assert(body.error === "UnsupportedLanguage", `Expected UnsupportedLanguage, got ${body.error}`);

      results.push({ name: "6. Translate PDF: Rejects unsupported language with 400", passed: true });
    } catch (e: any) {
      results.push({ name: "6. Translate PDF: Rejects unsupported language with 400", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 7: Translate PDF: English to Tamil with Unicode Script Preservation
    // -----------------------------------------------------------------
    try {
      const origIsConfigured = AiProviderManager.isConfigured;
      const origGenerate = AiProviderManager.generateCompletion;

      AiProviderManager.isConfigured = () => true;
      AiProviderManager.generateCompletion = async () => {
        return {
          text: "--- Page 1 ---\nஅத்தியாயம் 1: நிதி பகுப்பாய்வு.\nஅனைத்து பிரிவுகளிலும் உயர் செயல்திறன் எட்டப்பட்டுள்ளது.\nமுடிவு: செயல்பாடு வெற்றிகரமாக முடிந்தது.",
          model: "gpt-4o-mini",
          tokensUsed: 195,
        };
      };

      const form = new FormData();
      form.append("file", new Blob([samplePdfBuffer as any], { type: "application/pdf" }), "financial_tamil.pdf");
      form.append("sourceLanguage", "English");
      form.append("targetLanguage", "Tamil");
      form.append("mode", "FULL");

      const res = await fetch(`${baseUrl}/pdf/ai/translate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      AiProviderManager.isConfigured = origIsConfigured;
      AiProviderManager.generateCompletion = origGenerate;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.targetLanguage === "Tamil", "Target language is Tamil");
      assert(body.data.translatedText.includes("அத்தியாயம்"), "Preserved Tamil Unicode characters");
      assert(body.data.sideBySideEntries.length > 0, "Generated side-by-side comparative entries");

      results.push({ name: "7. Translate PDF: English to Tamil with Unicode script preservation", passed: true });
    } catch (e: any) {
      results.push({ name: "7. Translate PDF: English to Tamil with Unicode script preservation", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 8: Translate PDF: Selected Text Mode
    // -----------------------------------------------------------------
    try {
      const origIsConfigured = AiProviderManager.isConfigured;
      const origGenerate = AiProviderManager.generateCompletion;

      AiProviderManager.isConfigured = () => true;
      AiProviderManager.generateCompletion = async () => {
        return {
          text: "Spanish translation: Alta escalabilidad y rendimiento validado.",
          model: "gpt-4o-mini",
          tokensUsed: 40,
        };
      };

      const form = new FormData();
      form.append("file", new Blob([samplePdfBuffer as any], { type: "application/pdf" }), "doc.pdf");
      form.append("targetLanguage", "Spanish");
      form.append("mode", "SELECTED_TEXT");
      form.append("selectedText", "High scalability and validated throughput.");

      const res = await fetch(`${baseUrl}/pdf/ai/translate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      AiProviderManager.isConfigured = origIsConfigured;
      AiProviderManager.generateCompletion = origGenerate;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.mode === "SELECTED_TEXT", "Executed in SELECTED_TEXT mode");
      assert(body.data.translatedText.includes("Spanish translation"), "Returned translated excerpt");

      results.push({ name: "8. Translate PDF: Selected text mode executes accurately", passed: true });
    } catch (e: any) {
      results.push({ name: "8. Translate PDF: Selected text mode executes accurately", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 9: AI Document History: User Can List History Entries
    // -----------------------------------------------------------------
    let testHistoryId = "";
    try {
      const res = await fetch(`${baseUrl}/pdf/ai/history`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(Array.isArray(body.data), "History data is an array");
      assert(body.data.length >= 3, `Expected at least 3 history entries, got ${body.data.length}`);

      testHistoryId = body.data[0].id;
      assert(Boolean(testHistoryId), "Retrieved history record ID");

      results.push({ name: "9. AI Document History: Retrieves chronological user history entries", passed: true });
    } catch (e: any) {
      results.push({ name: "9. AI Document History: Retrieves chronological user history entries", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 10: AI Document History: Filter by Operation Type (MARKDOWN vs TRANSLATION)
    // -----------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/pdf/ai/history?type=CONVERSION`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.every((j: any) => j.jobType === "CONVERSION"), "Filtered strictly by CONVERSION");

      results.push({ name: "10. AI Document History: Filters by operation type (CONVERSION)", passed: true });
    } catch (e: any) {
      results.push({ name: "10. AI Document History: Filters by operation type (CONVERSION)", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 11: Security & Tenant Isolation: Cross-User History Access Blocked
    // -----------------------------------------------------------------
    try {
      // User B attempts to delete User A's history record
      const delRes = await fetch(`${baseUrl}/pdf/ai/history/${testHistoryId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userBToken}` },
      });

      assert(delRes.status === 404, `Expected 404 for cross-user history deletion, got ${delRes.status}`);
      const delBody: any = await delRes.json();
      assert(delBody.error === "HistoryNotFound", `Expected HistoryNotFound error, got ${delBody.error}`);

      results.push({ name: "11. Security: Cross-user history access strictly blocked (404)", passed: true });
    } catch (e: any) {
      results.push({ name: "11. Security: Cross-user history access strictly blocked (404)", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 12: Security: History Owner Successfully Deletes Record
    // -----------------------------------------------------------------
    try {
      const delRes = await fetch(`${baseUrl}/pdf/ai/history/${testHistoryId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      assert(delRes.status === 200, `Expected 200 for owner deletion, got ${delRes.status}`);

      // Verify deletion in database
      const check = await prisma.aiJob.findUnique({ where: { id: testHistoryId } });
      assert(check === null, "Record successfully erased from database");

      results.push({ name: "12. Security: Owner can permanently delete history entry", passed: true });
    } catch (e: any) {
      results.push({ name: "12. Security: Owner can permanently delete history entry", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 13: Background Job Status Polling
    // -----------------------------------------------------------------
    try {
      // Create a test job
      const dummyJob = await prisma.aiJob.create({
        data: {
          userId,
          jobType: "SUMMARIZATION",
          status: "COMPLETED",
          progress: 100,
          metadata: { note: "Unit test job status" },
        },
      });

      const res = await fetch(`${baseUrl}/pdf/ai/jobs/${dummyJob.id}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.id === dummyJob.id, "Returned correct job status");
      assert(body.data.status === "COMPLETED", "Status is COMPLETED");

      results.push({ name: "13. Background Job Status: Queries job progress and metadata", passed: true });
    } catch (e: any) {
      results.push({ name: "13. Background Job Status: Queries job progress and metadata", passed: false, error: e.message });
    }

    // -----------------------------------------------------------------
    // TEST 14: Unauthorized API Request Rejected (401)
    // -----------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/pdf/ai/history`, {
        method: "GET",
      });

      assert(res.status === 401, `Expected 401 Unauthorized without token, got ${res.status}`);
      results.push({ name: "14. Security: Rejects unauthenticated requests with 401", passed: true });
    } catch (e: any) {
      results.push({ name: "14. Security: Rejects unauthenticated requests with 401", passed: false, error: e.message });
    }

  } finally {
    // Cleanup test users and data
    await prisma.document.deleteMany({
      where: { user: { email: { in: [testUserEmail, userBEmail] } } },
    }).catch(() => {});
    await prisma.aiJob.deleteMany({
      where: { user: { email: { in: [testUserEmail, userBEmail] } } },
    }).catch(() => {});
    await prisma.user.deleteMany({
      where: { email: { in: [testUserEmail, userBEmail] } },
    }).catch(() => {});

    server.close();
  }

  console.log("-------------------------------------------------");
  for (const r of results) {
    if (r.passed) {
      console.log(`  [PASS] ${r.name}`);
    } else {
      console.log(`  [FAIL] ${r.name}`);
      console.log(`         ${r.error}`);
    }
  }
  console.log("-------------------------------------------------");

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`Results: ${passedCount}/${results.length} PASSED\n`);

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runPhase6AiTestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
