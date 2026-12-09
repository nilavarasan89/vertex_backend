import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";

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

async function runAiTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — AI Assistant Gateway Tests (Phase 2)");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const userAEmail = `ai-test-a-${Date.now()}@example.com`;
  const userBEmail = `ai-test-b-${Date.now()}@example.com`;
  let userAToken = "";
  let userBToken = "";
  let userAId = "";
  let userBId = "";
  let userADocId = "";
  let convAId = "";

  try {
    // Setup User A
    const regResA = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userAEmail,
        password: "Password123!",
        fullName: "AI User A",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBodyA: any = await regResA.json();
    userAToken = regBodyA.accessToken;
    userAId = regBodyA.user.id;

    // Setup User B
    const regResB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userBEmail,
        password: "Password123!",
        fullName: "AI User B",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBodyB: any = await regResB.json();
    userBToken = regBodyB.accessToken;
    userBId = regBodyB.user.id;

    // Create a mock document directly for User A
    const docA = await prisma.document.create({
      data: {
        userId: userAId,
        title: "Test Financial Report.pdf",
        fileName: "test-fin-report.pdf",
        originalName: "Test Financial Report.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: BigInt(2048),
        storagePath: "/tmp/test-fin-report.pdf",
        storageKey: `key-${Date.now()}`,
      },
    });
    userADocId = docA.id;

    // 1. Unauthorized access check
    try {
      const res = await fetch(`${baseUrl}/ai/conversations`, {
        method: "GET",
      });
      assert(res.status === 401, `Expected 401 for unauthenticated request, got ${res.status}`);
      results.push({ name: "1. Rejects unauthenticated AI assistant requests with 401", passed: true });
    } catch (e: any) {
      results.push({ name: "1. Rejects unauthenticated AI assistant requests with 401", passed: false, error: e.message });
    }

    // 2. Zod validation on create conversation
    try {
      const res = await fetch(`${baseUrl}/ai/conversations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          documentId: "not-a-valid-uuid",
        }),
      });
      assert(res.status === 400, `Expected 400 for invalid UUID, got ${res.status}`);
      results.push({ name: "2. Validates conversation creation payload with Zod", passed: true });
    } catch (e: any) {
      results.push({ name: "2. Validates conversation creation payload with Zod", passed: false, error: e.message });
    }

    // 3. Create conversation without document
    try {
      const res = await fetch(`${baseUrl}/ai/conversations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          title: "General Research Chat",
        }),
      });
      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.title === "General Research Chat", "Title matches");
      assert(body.data.documentId === null, "documentId is null");
      results.push({ name: "3. Creates standalone conversation without document", passed: true });
    } catch (e: any) {
      results.push({ name: "3. Creates standalone conversation without document", passed: false, error: e.message });
    }

    // 4. Create conversation with owned document
    try {
      const res = await fetch(`${baseUrl}/ai/conversations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          documentId: userADocId,
        }),
      });
      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.documentId === userADocId, "Bound to user A's document");
      assert(body.data.title === "Chat: Test Financial Report.pdf", "Auto-generated document chat title");
      convAId = body.data.id;
      results.push({ name: "4. Creates conversation bound to user-owned document", passed: true });
    } catch (e: any) {
      results.push({ name: "4. Creates conversation bound to user-owned document", passed: false, error: e.message });
    }

    // 5. Reject attaching document owned by another user (User B tries attaching User A's doc)
    try {
      const res = await fetch(`${baseUrl}/ai/conversations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userBToken}`,
        },
        body: JSON.stringify({
          documentId: userADocId,
        }),
      });
      assert(res.status === 404, `Expected 404 for cross-user document attachment, got ${res.status}`);
      results.push({ name: "5. Enforces document ownership (rejects cross-user document binding)", passed: true });
    } catch (e: any) {
      results.push({ name: "5. Enforces document ownership (rejects cross-user document binding)", passed: false, error: e.message });
    }

    // 6. List conversations strictly scoped to active user
    try {
      const resA = await fetch(`${baseUrl}/ai/conversations`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      const bodyA: any = await resA.json();
      assert(bodyA.data.length === 2, `User A should have 2 conversations, got ${bodyA.data.length}`);

      const resB = await fetch(`${baseUrl}/ai/conversations`, {
        headers: { Authorization: `Bearer ${userBToken}` },
      });
      const bodyB: any = await resB.json();
      assert(bodyB.data.length === 0, `User B should have 0 conversations, got ${bodyB.data.length}`);

      results.push({ name: "6. User conversation listings are strictly isolated", passed: true });
    } catch (e: any) {
      results.push({ name: "6. User conversation listings are strictly isolated", passed: false, error: e.message });
    }

    // 7. Cross-user access to single conversation is blocked
    try {
      const res = await fetch(`${baseUrl}/ai/conversations/${convAId}`, {
        headers: { Authorization: `Bearer ${userBToken}` },
      });
      assert(res.status === 404, `Expected 404 when User B reads User A's conversation, got ${res.status}`);
      results.push({ name: "7. Prevents unauthorized cross-tenant conversation access", passed: true });
    } catch (e: any) {
      results.push({ name: "7. Prevents unauthorized cross-tenant conversation access", passed: false, error: e.message });
    }

    // 8. Post message and verify transparent pending status
    try {
      const res = await fetch(`${baseUrl}/ai/conversations/${convAId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          content: "Can you summarize key revenue figures from page 1?",
        }),
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.userMessage.content === "Can you summarize key revenue figures from page 1?", "User message persisted");
      assert(body.data.aiStatus === "PENDING_AI_SERVICE", "Reports transparent pending status");
      assert(body.data.assistantMessage === null, "Does not emit fake assistant responses");
      results.push({ name: "8. Persists user message and returns pending service state without fake answers", passed: true });
    } catch (e: any) {
      results.push({ name: "8. Persists user message and returns pending service state without fake answers", passed: false, error: e.message });
    }

    // 9. Message validation (rejects empty content)
    try {
      const res = await fetch(`${baseUrl}/ai/conversations/${convAId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({
          content: "   ",
        }),
      });
      assert(res.status === 400, `Expected 400 for empty content, got ${res.status}`);
      results.push({ name: "9. Rejects empty message content via Zod validation", passed: true });
    } catch (e: any) {
      results.push({ name: "9. Rejects empty message content via Zod validation", passed: false, error: e.message });
    }

    // 10. Retrieve conversation with message history
    try {
      const res = await fetch(`${baseUrl}/ai/conversations/${convAId}`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.messages.length === 1, "Contains 1 message in history");
      assert(body.data.messages[0].sender === "USER", "Message sender is USER");
      results.push({ name: "10. Retrieves conversation with complete message history", passed: true });
    } catch (e: any) {
      results.push({ name: "10. Retrieves conversation with complete message history", passed: false, error: e.message });
    }

    // 11. Delete conversation cascades messages
    try {
      const delRes = await fetch(`${baseUrl}/ai/conversations/${convAId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      assert(delRes.status === 200, `Expected 200, got ${delRes.status}`);

      // Verify messages are cascaded
      const remainingMessages = await prisma.aiMessage.findMany({
        where: { conversationId: convAId },
      });
      assert(remainingMessages.length === 0, "Messages cascaded upon conversation deletion");
      results.push({ name: "11. Deletes conversation and cascades message records", passed: true });
    } catch (e: any) {
      results.push({ name: "11. Deletes conversation and cascades message records", passed: false, error: e.message });
    }

    // 12. AI Job status endpoint
    try {
      // Create a test job directly
      const testJob = await prisma.aiJob.create({
        data: {
          userId: userAId,
          jobType: "INGESTION",
          status: "QUEUED",
          progress: 0,
        },
      });

      const res = await fetch(`${baseUrl}/ai/jobs/${testJob.id}`, {
        headers: { Authorization: `Bearer ${userAToken}` },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const body: any = await res.json();
      assert(body.data.id === testJob.id, "Job ID matches");
      assert(body.data.status === "QUEUED", "Job status matches");

      // User B cannot query User A's job
      const resB = await fetch(`${baseUrl}/ai/jobs/${testJob.id}`, {
        headers: { Authorization: `Bearer ${userBToken}` },
      });
      assert(resB.status === 404, "User B cannot query User A's job");

      results.push({ name: "12. AI job status endpoint enforces user isolation", passed: true });
    } catch (e: any) {
      results.push({ name: "12. AI job status endpoint enforces user isolation", passed: false, error: e.message });
    }
  } finally {
    // Cleanup created test records
    await prisma.user.deleteMany({
      where: { email: { in: [userAEmail, userBEmail] } },
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Print results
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

runAiTestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
