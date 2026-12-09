import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { FeatureRegistry } from "../modules/assistant/feature-registry";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
  details?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runAssistantRecommendationTests() {
  console.log("================================================================================");
  console.log("  Vertex Docs — Smart Feature Recommendation Backend Test Suite (Phase 1)");
  console.log("================================================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const userAEmail = `assistant-user-a-${Date.now()}@vertexdocs.test`;
  const userBEmail = `assistant-user-b-${Date.now()}@vertexdocs.test`;
  const testPassword = "Password123!";

  let tokenA = "";
  let tokenB = "";
  let userAId = "";
  let userBId = "";
  let conversationAId = "";

  try {
    // -------------------------------------------------------------------------
    // Setup Test Users
    // -------------------------------------------------------------------------
    const signupAResp = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: userAEmail, password: testPassword, fullName: "User A", termsAccepted: true, privacyNoticeAcknowledged: true }),
    });
    const signupAData: any = await signupAResp.json();
    tokenA = signupAData.accessToken;
    userAId = signupAData.user?.id;

    const signupBResp = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: userBEmail, password: testPassword, fullName: "User B", termsAccepted: true, privacyNoticeAcknowledged: true }),
    });
    const signupBData: any = await signupBResp.json();
    tokenB = signupBData.accessToken;
    userBId = signupBData.user?.id;

    assert(!!tokenA && !!tokenB, "Failed to create test users with valid tokens");

    // -------------------------------------------------------------------------
    // Test 1: PDF Compression Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "My PDF file is too big (over 15MB) and I need to reduce its size to email it",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.success === true, "Response success must be true");
      assert(json.data.recommendedFeature?.id === "pdf_compress", "Should recommend pdf_compress");
      assert(json.data.navigationRoute === "/pdf_tools/compress", "Route must be /pdf_tools/compress");
      assert(json.data.confidence >= 0.7, `Confidence should be >= 0.7, got ${json.data.confidence}`);
      assert(json.data.needsClarification === false, "Should not need clarification");
      assert(json.data.detectedIntent === "compress_pdf", `Intent should be compress_pdf, got ${json.data.detectedIntent}`);

      conversationAId = json.data.conversationId;
      assert(!!conversationAId, "Must return valid conversationId");

      results.push({
        name: "1. PDF compression recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "1. PDF compression recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 2: PDF Merge Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "How can I combine multiple PDF contracts into a single document?",
          conversationId: conversationAId,
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature?.id === "pdf_merge", "Should recommend pdf_merge");
      assert(json.data.navigationRoute === "/pdf_tools/merge", "Route must be /pdf_tools/merge");
      assert(json.data.confidence >= 0.7, `Confidence should be >= 0.7, got ${json.data.confidence}`);
      assert(json.data.detectedIntent === "merge_pdf", `Intent should be merge_pdf, got ${json.data.detectedIntent}`);

      results.push({
        name: "2. PDF merge recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "2. PDF merge recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 3: Word to PDF Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Convert my docx file to pdf",
          documentContext: {
            fileName: "project_proposal.docx",
            mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          },
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature?.id === "word_to_pdf", "Should recommend word_to_pdf");
      assert(json.data.navigationRoute === "/pdf_tools/word_to_pdf", "Route must be /pdf_tools/word_to_pdf");
      assert(json.data.confidence >= 0.75, `Confidence should be >= 0.75, got ${json.data.confidence}`);

      results.push({
        name: "3. Word to PDF recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "3. Word to PDF recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 4: Document Summarization Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Give me a concise summary and key bullet points of this long research paper",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature?.id === "ai_pdf_summarizer", "Should recommend ai_pdf_summarizer");
      assert(json.data.navigationRoute === "/pdf_intelligence/summarize", "Route must be /pdf_intelligence/summarize");
      assert(json.data.confidence >= 0.7, `Confidence should be >= 0.7, got ${json.data.confidence}`);

      results.push({
        name: "4. Document summarization recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "4. Document summarization recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 5: Document Translation Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "I need to translate this German technical manual into Spanish while keeping formatting intact",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature?.id === "pdf_translator", "Should recommend pdf_translator");
      assert(json.data.navigationRoute === "/pdf_intelligence/translate", "Route must be /pdf_intelligence/translate");
      assert(json.data.confidence >= 0.7, `Confidence should be >= 0.7, got ${json.data.confidence}`);

      results.push({
        name: "5. Document translation recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "5. Document translation recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 6: Local Vault Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Keep my confidential files private on my phone without uploading to cloud servers",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature?.id === "local_vault", "Should recommend local_vault");
      assert(json.data.navigationRoute === "/documents?filter=local", "Route must be /documents?filter=local");
      assert(json.data.confidence >= 0.7, `Confidence should be >= 0.7, got ${json.data.confidence}`);

      results.push({
        name: "6. Local Vault recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "6. Local Vault recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 7: Cloud Vault Recommendation
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "How do I backup and sync my documents to cloud S3 across devices?",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature?.id === "cloud_vault", "Should recommend cloud_vault");
      assert(json.data.navigationRoute === "/documents?filter=cloud", "Route must be /documents?filter=cloud");
      assert(json.data.confidence >= 0.7, `Confidence should be >= 0.7, got ${json.data.confidence}`);

      results.push({
        name: "7. Cloud Vault recommendation",
        passed: true,
        details: `Feature: ${json.data.recommendedFeature.name} | Confidence: ${json.data.confidence} | Route: ${json.data.navigationRoute}`,
      });
    } catch (e: any) {
      results.push({ name: "7. Cloud Vault recommendation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 8: Unknown Requests (No false hallucination)
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Can you give me a recipe for delicious chocolate cake with cocoa frosting?",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.recommendedFeature === null, "Should return null for non-document query");
      assert(json.data.navigationRoute === "", "Route should be empty string");
      assert(json.data.confidence < 0.35, `Confidence must be < 0.35, got ${json.data.confidence}`);
      assert(json.data.detectedIntent === "unknown_intent", `Intent must be unknown_intent, got ${json.data.detectedIntent}`);

      results.push({
        name: "8. Unknown requests handling",
        passed: true,
        details: `Gracefully handled with confidence ${json.data.confidence} and null recommendation`,
      });
    } catch (e: any) {
      results.push({ name: "8. Unknown requests handling", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 9: Ambiguous Requests (needsClarification = true)
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "edit file",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.needsClarification === true, "needsClarification must be true for generic 'edit file'");
      assert(
        Array.isArray(json.data.clarificationQuestions) && json.data.clarificationQuestions.length >= 2,
        "Must provide clarification questions"
      );
      assert(
        Array.isArray(json.data.alternativeFeatures) && json.data.alternativeFeatures.length >= 2,
        "Must provide candidate alternative features"
      );

      results.push({
        name: "9. Ambiguous requests detection",
        passed: true,
        details: `Flagged needsClarification: true with ${json.data.clarificationQuestions.length} clarifying questions`,
      });
    } catch (e: any) {
      results.push({ name: "9. Ambiguous requests detection", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 10: Multi-step Workflows
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "I want to scan receipts, merge them together, compress the file, and protect it with a password",
        }),
      });
      const json: any = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(json.data.detectedIntent === "multi_step_workflow", `Expected multi_step_workflow, got ${json.data.detectedIntent}`);
      assert(Array.isArray(json.data.workflowSteps), "workflowSteps must be an array");
      assert(json.data.workflowSteps.length === 4, `Expected 4 steps, got ${json.data.workflowSteps.length}`);

      // Verify sequence
      assert(json.data.workflowSteps[0].featureId === "pdf_scan", "Step 1 must be pdf_scan");
      assert(json.data.workflowSteps[1].featureId === "pdf_merge", "Step 2 must be pdf_merge");
      assert(json.data.workflowSteps[2].featureId === "pdf_compress", "Step 3 must be pdf_compress");
      assert(json.data.workflowSteps[3].featureId === "pdf_protect", "Step 4 must be pdf_protect");
      assert(json.data.recommendedFeature?.id === "pdf_scan", "Primary recommendation must be Step 1");

      results.push({
        name: "10. Multi-step workflows sequencing",
        passed: true,
        details: `Generated ordered workflow: ${json.data.workflowSteps.map((s: any) => `${s.stepNumber}. ${s.name}`).join(" -> ")}`,
      });
    } catch (e: any) {
      results.push({ name: "10. Multi-step workflows sequencing", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 11: Invalid JWT Rejection (401)
    // -------------------------------------------------------------------------
    try {
      const resNoAuth = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "merge pdfs" }),
      });
      assert(resNoAuth.status === 401, `Expected 401 without auth, got ${resNoAuth.status}`);

      const resBadAuth = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer invalid.jwt.token.here",
        },
        body: JSON.stringify({ message: "merge pdfs" }),
      });
      assert(resBadAuth.status === 401, `Expected 401 with bad auth, got ${resBadAuth.status}`);

      results.push({
        name: "11. Invalid JWT rejection (401)",
        passed: true,
        details: "Properly rejected unauthenticated and forged requests with HTTP 401",
      });
    } catch (e: any) {
      results.push({ name: "11. Invalid JWT rejection (401)", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 12: Cross-user Conversation Access Isolation (Multi-Tenancy)
    // -------------------------------------------------------------------------
    try {
      // User B attempts to read User A's conversation
      const readOtherResp = await fetch(
        `${baseUrl}/assistant/conversations/${conversationAId}`,
        {
          headers: { Authorization: `Bearer ${tokenB}` },
        }
      );
      assert(
        readOtherResp.status === 404,
        `Expected 404 when reading other user's conversation, got ${readOtherResp.status}`
      );

      // User B attempts to delete User A's conversation
      const deleteOtherResp = await fetch(
        `${baseUrl}/assistant/conversations/${conversationAId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${tokenB}` },
        }
      );
      assert(
        deleteOtherResp.status === 404,
        `Expected 404 when deleting other user's conversation, got ${deleteOtherResp.status}`
      );

      // User A can read their own conversation
      const readOwnResp = await fetch(
        `${baseUrl}/assistant/conversations/${conversationAId}`,
        {
          headers: { Authorization: `Bearer ${tokenA}` },
        }
      );
      assert(readOwnResp.status === 200, `Expected 200 reading own conversation, got ${readOwnResp.status}`);
      const ownData: any = await readOwnResp.json();
      assert(ownData.data.messages.length >= 2, "Conversation must contain user and assistant messages");

      // User A can submit feedback
      const feedbackResp = await fetch(`${baseUrl}/assistant/feedback`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          conversationId: conversationAId,
          rating: 5,
          helpful: true,
          comments: "Accurate recommendation and direct navigation route!",
        }),
      });
      assert(feedbackResp.status === 201, `Expected 201 for feedback, got ${feedbackResp.status}`);

      // User A deletes their conversation
      const deleteOwnResp = await fetch(
        `${baseUrl}/assistant/conversations/${conversationAId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${tokenA}` },
        }
      );
      assert(deleteOwnResp.status === 200, `Expected 200 deleting own conversation, got ${deleteOwnResp.status}`);

      results.push({
        name: "12. Multi-tenant conversation isolation & feedback",
        passed: true,
        details: "Cross-user reads & deletes blocked with 404; feedback logged and deletion verified",
      });
    } catch (e: any) {
      results.push({
        name: "12. Multi-tenant conversation isolation & feedback",
        passed: false,
        error: e.message,
      });
    }

    // -------------------------------------------------------------------------
    // Bonus Check: Feature Registry Availability Integrity
    // -------------------------------------------------------------------------
    try {
      const allFeatures = FeatureRegistry.getAllFeatures();
      const availableFeatures = FeatureRegistry.getAvailableFeatures();
      const unavail = allFeatures.find((f) => f.id === "cloud_ocr_pipeline");

      assert(allFeatures.length >= 38, `Expected at least 38 registered features, got ${allFeatures.length}`);
      assert(unavail?.availabilityStatus === "UNAVAILABLE", "cloud_ocr_pipeline must be UNAVAILABLE");
      assert(
        !availableFeatures.some((f) => f.id === "cloud_ocr_pipeline"),
        "Unavailable features must not appear in availableFeatures"
      );

      results.push({
        name: "13. Feature registry integrity & unavailable feature safeguarding",
        passed: true,
        details: `Total features: ${allFeatures.length} | Active available: ${availableFeatures.length} | Zero false implementations exposed`,
      });
    } catch (e: any) {
      results.push({
        name: "13. Feature registry integrity & unavailable feature safeguarding",
        passed: false,
        error: e.message,
      });
    }
  } finally {
    // Cleanup test users from DB
    if (userAId || userBId) {
      try {
        await prisma.user.deleteMany({
          where: { id: { in: [userAId, userBId].filter(Boolean) } },
        });
      } catch (cleanupErr) {
        console.warn("Cleanup warning:", cleanupErr);
      }
    }
    server.close();
  }

  // ---------------------------------------------------------------------------
  // Summary Report
  // ---------------------------------------------------------------------------
  console.log("\n================================================================================");
  console.log("  PHASE 1 TEST EXECUTION SUMMARY");
  console.log("================================================================================");
  let passedCount = 0;
  for (const r of results) {
    const symbol = r.passed ? "✔ PASS" : "✖ FAIL";
    console.log(`${symbol} : ${r.name}`);
    if (r.details) console.log(`         ${r.details}`);
    if (r.error) console.log(`         ERROR: ${r.error}`);
    if (r.passed) passedCount++;
  }
  console.log("================================================================================");
  console.log(`TOTAL: ${results.length} | PASSED: ${passedCount} | FAILED: ${results.length - passedCount}`);
  console.log("================================================================================\n");

  if (passedCount < results.length) {
    process.exit(1);
  }
}

runAssistantRecommendationTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
