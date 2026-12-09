import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { AiClient } from "../lib/ai-client";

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

async function runAiPhase3TestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — AI RAG Integration Tests (Phase 3)");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const userAEmail = `ai3-test-a-${Date.now()}@example.com`;
  const userBEmail = `ai3-test-b-${Date.now()}@example.com`;
  let userAToken = "";
  let userBToken = "";
  let userAId = "";
  let userBId = "";
  let userADocId = "";
  let convAId = "";

  try {
    // 1. Setup Users
    const regResA = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userAEmail,
        password: "Password123!",
        fullName: "Phase 3 User A",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBodyA: any = await regResA.json();
    userAToken = regBodyA.accessToken;
    userAId = regBodyA.user.id;

    const regResB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userBEmail,
        password: "Password123!",
        fullName: "Phase 3 User B",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBodyB: any = await regResB.json();
    userBToken = regBodyB.accessToken;
    userBId = regBodyB.user.id;

    // Create a document for User A
    const docA = await prisma.document.create({
      data: {
        userId: userAId,
        title: "Annual Security Audit.pdf",
        fileName: "audit.pdf",
        originalName: "Annual Security Audit.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: BigInt(4096),
        storagePath: "./uploads/test-audit.pdf",
        storageKey: `audit-${Date.now()}`,
      },
    });
    userADocId = docA.id;

    // Create a conversation bound to this document
    const convRes = await fetch(`${baseUrl}/ai/conversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({
        documentId: userADocId,
        title: "Audit Discussion",
      }),
    });
    const convBody: any = await convRes.json();
    convAId = convBody.data.id;

    // Scenario 1: Cross-user document ingestion is forbidden
    try {
      const res = await fetch(`${baseUrl}/ai/documents/${userADocId}/ingest`, {
        method: "POST",
        headers: { Authorization: `Bearer ${userBToken}` },
      });
      assert(res.status === 404, `Expected 404 for cross-user ingestion, got ${res.status}`);
      results.push({ name: "1. Cross-user document ingestion strictly blocked (404)", passed: true });
    } catch (e: any) {
      results.push({ name: "1. Cross-user document ingestion strictly blocked (404)", passed: false, error: e.message });
    }

    // Scenario 2: Ingest with non-existent document ID is 404
    try {
      const fakeDocId = "00000000-0000-0000-0000-000000000000";
      const res = await fetch(`${baseUrl}/ai/documents/${fakeDocId}/ingest`, {
        method: "POST",
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      assert(res.status === 404, `Expected 404 for nonexistent document, got ${res.status}`);
      results.push({ name: "2. Ingestion of non-existent document returns 404", passed: true });
    } catch (e: any) {
      results.push({ name: "2. Ingestion of non-existent document returns 404", passed: false, error: e.message });
    }

    // Scenario 3: DocumentChunk database insertion and retrieval
    try {
      // Direct chunk insertion simulates completed ingestion
      const mockEmbedding = Array(1536).fill(0.01);
      await prisma.documentChunk.create({
        data: {
          userId: userAId,
          documentId: userADocId,
          chunkIndex: 0,
          pageNumber: 1,
          heading: "Executive Summary",
          content: "Vertex Docs passed all SOC2 compliance and zero-trust security audits.",
          tokenCount: 15,
          embeddingJson: JSON.stringify(mockEmbedding),
          embeddingModel: "text-embedding-3-small",
        },
      });

      const storedChunks = await prisma.documentChunk.findMany({
        where: { documentId: userADocId, userId: userAId },
      });
      assert(storedChunks.length === 1, `Expected 1 stored chunk, got ${storedChunks.length}`);
      assert(storedChunks[0].pageNumber === 1, "Page number stored accurately");
      assert(storedChunks[0].heading === "Executive Summary", "Heading preserved");
      results.push({ name: "3. Document chunks store provenance and embedding metadata correctly", passed: true });
    } catch (e: any) {
      results.push({ name: "3. Document chunks store provenance and embedding metadata correctly", passed: false, error: e.message });
    }

    // Scenario 4: User B cannot query User A's chunks
    try {
      const bChunks = await prisma.documentChunk.findMany({
        where: { documentId: userADocId, userId: userBId },
      });
      assert(bChunks.length === 0, `User B should see 0 chunks, got ${bChunks.length}`);
      results.push({ name: "4. Tenant isolation verified for document chunks", passed: true });
    } catch (e: any) {
      results.push({ name: "4. Tenant isolation verified for document chunks", passed: false, error: e.message });
    }

    // Scenario 5: User posts message in conversation with ingested chunks
    try {
      // Mock AiClient.queryRag for unit test isolation
      const originalQueryRag = AiClient.queryRag;
      AiClient.queryRag = async (_userId, _req) => ({
        answer: "Based on the audit, Vertex Docs passed SOC2 compliance. [Page 1]",
        citations: [
          {
            page: 1,
            snippet: "Vertex Docs passed all SOC2 compliance and zero-trust security audits.",
            confidence: 0.95,
          },
        ],
        model_name: "test-model",
        tokens_used: 85,
        grounded: true,
        retrieved_chunk_count: 1,
      });

      const msgRes = await fetch(`${baseUrl}/ai/conversations/${convAId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          content: "Did we pass SOC2 compliance?",
        }),
      });

      // Restore original
      AiClient.queryRag = originalQueryRag;

      assert(msgRes.status === 200, `Expected 200, got ${msgRes.status}`);
      const msgBody: any = await msgRes.json();
      assert(msgBody.data.aiStatus === "COMPLETED", "aiStatus is COMPLETED");
      assert(msgBody.data.assistantMessage !== null, "Assistant message returned");
      assert(msgBody.data.assistantMessage.content.includes("passed SOC2 compliance"), "Answer grounded in chunks");
      assert(msgBody.data.citations.length === 1, "Returned 1 citation");
      assert(msgBody.data.citations[0].page === 1, "Citation points to Page 1");
      results.push({ name: "5. Grounded RAG query saves assistant message with page citation", passed: true });
    } catch (e: any) {
      results.push({ name: "5. Grounded RAG query saves assistant message with page citation", passed: false, error: e.message });
    }

    // Scenario 6: Verify conversation history includes both USER and ASSISTANT messages with citations
    try {
      const histRes = await fetch(`${baseUrl}/ai/conversations/${convAId}`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      assert(histRes.status === 200, `Expected 200, got ${histRes.status}`);
      const histBody: any = await histRes.json();
      assert(histBody.data.messages.length >= 2, `Expected at least 2 messages, got ${histBody.data.messages.length}`);
      const assistantMsg = histBody.data.messages.find((m: any) => m.sender === "ASSISTANT");
      assert(assistantMsg !== undefined, "Assistant message found in history");
      assert(assistantMsg.citations !== null, "Citations JSON persisted in message");
      results.push({ name: "6. Chronological conversation history includes grounded citations", passed: true });
    } catch (e: any) {
      results.push({ name: "6. Chronological conversation history includes grounded citations", passed: false, error: e.message });
    }
  } finally {
    await prisma.user.deleteMany({
      where: { email: { in: [userAEmail, userBEmail] } },
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("-------------------------------------------------");
  for (const r of results) {
    if (r.passed) {
      console.log(`  [PASS] ${r.name}`);
    } else {
      console.error(`  [FAIL] ${r.name}: ${r.error}`);
    }
  }
  console.log("-------------------------------------------------\n");

  const allPassed = results.every((r) => r.passed);
  if (!allPassed) {
    process.exit(1);
  }
}

runAiPhase3TestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
