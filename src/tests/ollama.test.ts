import http from "http";
import assert from "assert";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { signAccessToken } from "../utils/token";
import { OllamaService } from "../services/ollama.service";
import { OllamaQuotaService } from "../services/ollama-quota.service";
import { AiToolAllowlistService } from "../services/ai-tool-allowlist.service";
import { AiProviderManager } from "../lib/ai-provider";
import { env } from "../config/environment";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function recordTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, error: err.message });
    console.error(`  ✗ ${name}:`, err.message);
  }
}

async function runOllamaTestSuite() {
  console.log("==================================================================");
  console.log("  Vertex Docs Mobile — Phase 4: Ollama Backend Integration Tests");
  console.log("==================================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const timestamp = Date.now();
  const testEmailA = `ollama-test-a-${timestamp}@example.com`;
  const testEmailB = `ollama-test-b-${timestamp}@example.com`;
  const dummyPassword = "SecurePassword123!";

  let userA: any;
  let userB: any;
  let tokenA: string; // User A: cloudAiConsent = false
  let tokenB: string; // User B: cloudAiConsent = true

  try {
    // -------------------------------------------------------------
    // Setup Test Users in Database
    // -------------------------------------------------------------
    // User A: NO Cloud AI Consent
    const regResA = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testEmailA,
        password: dummyPassword,
        fullName: "Ollama Tester A",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
        cloudAiConsent: false,
      }),
    });
    const regDataA = (await regResA.json()) as any;
    tokenA = regDataA.accessToken;
    userA = await prisma.user.findUnique({ where: { email: testEmailA } });

    // User B: WITH Cloud AI Consent
    const regResB = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testEmailB,
        password: dummyPassword,
        fullName: "Ollama Tester B",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
        cloudAiConsent: true,
      }),
    });
    const regDataB = (await regResB.json()) as any;
    tokenB = regDataB.accessToken;
    userB = await prisma.user.findUnique({ where: { email: testEmailB } });

    assert.ok(tokenA, "Token A should be established");
    assert.ok(tokenB, "Token B should be established");

    // =============================================================
    // 1. JWT Authentication Enforcement
    // =============================================================
    await recordTest("1.1 Reject unauthenticated GET /api/ollama/status", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/status`);
      assert.strictEqual(res.status, 401, `Expected 401 Unauthorized, got ${res.status}`);
    });

    await recordTest("1.2 Reject unauthenticated POST /api/ollama/chat", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Hello" }],
        }),
      });
      assert.strictEqual(res.status, 401, `Expected 401 Unauthorized, got ${res.status}`);
    });

    await recordTest("1.3 Reject unauthenticated POST /api/ollama/chat/stream", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Hello" }],
        }),
      });
      assert.strictEqual(res.status, 401, `Expected 401 Unauthorized, got ${res.status}`);
    });

    await recordTest("1.4 Accept valid JWT on GET /api/ollama/status", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/status`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
      const data = (await res.json()) as any;
      assert.ok(data.status, "Should return status string");
      assert.ok(data.quota, "Should return user quota status");
    });

    // =============================================================
    // 2. Ollama Connection Success & Model Availability
    // =============================================================
    await recordTest("2.1 Live Ollama health check detects running daemon and qwen3:1.7b", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/status`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as any;
      assert.strictEqual(data.isOnline, true, "Local Ollama daemon must be online");
      assert.strictEqual(data.status, "READY", "Status should be READY");
      assert.strictEqual(data.modelAvailable, true, "qwen3:1.7b must be available on local Ollama");
      assert.strictEqual(data.processingLocation, "local", "Should detect local processing location");
      assert.ok(data.latencyMs >= 0, "Latency measurement must be recorded");
    });

    // =============================================================
    // 3. Ollama Connection Failure Handling
    // =============================================================
    await recordTest("3.1 Health check against offline port reports OFFLINE gracefully", async () => {
      const offlineUrl = "http://127.0.0.1:54321";
      const res = await fetch(`${baseUrl}/api/ollama/status?endpointUrl=${encodeURIComponent(offlineUrl)}`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as any;
      assert.strictEqual(data.isOnline, false, "Offline endpoint should report isOnline=false");
      assert.strictEqual(data.status, "OFFLINE", "Status must be OFFLINE");
      assert.ok(data.error, "Error message must be populated");
    });

    await recordTest("3.2 Chat request against unreachable endpoint returns 503 without crashing", async () => {
      const offlineUrl = "http://127.0.0.1:54321";
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          endpointUrl: offlineUrl,
          messages: [{ role: "user", content: "Ping" }],
        }),
      });
      assert.strictEqual(res.status, 503, `Expected 503 Service Unavailable, got ${res.status}`);
      const err = (await res.json()) as any;
      assert.strictEqual(err.code, "OLLAMA_UNAVAILABLE");
    });

    // =============================================================
    // 4. Multi-turn Chat Response
    // =============================================================
    await recordTest("4.1 Live multi-turn chat returns assistant response with token metrics", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          messages: [
            { role: "system", content: "You are Vertex Docs assistant. Answer in one brief sentence." },
            { role: "user", content: "What is Vertex Docs?" },
          ],
          options: { maxTokens: 80 },
        }),
      });
      assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
      const data = (await res.json()) as any;
      assert.strictEqual(data.message.role, "assistant");
      assert.ok(data.message.content.length > 0 || data.message.thinking?.length > 0, "Response content or thinking must be present");
      assert.strictEqual(data.model, "qwen3:1.7b");
      assert.strictEqual(data.processingLocation, "local");
      assert.ok(data.tokensUsed > 0, "Tokens used must be recorded");
      assert.ok(data.durationMs > 0, "Duration must be recorded");
    });

    // =============================================================
    // 5. Streaming Chat Support (SSE)
    // =============================================================
    await recordTest("5.1 SSE streaming endpoint yields valid ndjson data chunks and terminates with done: true", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/chat/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          messages: [
            { role: "user", content: "Hi" },
          ],
          options: { maxTokens: 50 },
        }),
      });
      assert.strictEqual(res.status, 200);
      const contentType = res.headers.get("content-type") || "";
      assert.ok(contentType.includes("text/event-stream"), "Response must be text/event-stream");

      const bodyText = await res.text();
      assert.ok(bodyText.includes("data:"), "Stream must include SSE data lines");
      assert.ok(bodyText.includes('"done":true'), "Stream must complete with done: true");
    });

    // =============================================================
    // 6. Consent Enforcement by Processing Location
    // =============================================================
    await recordTest("6.1 Local Ollama processing succeeds without Cloud AI consent", async () => {
      // User A has cloudAiConsent: false
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Is local processing allowed?" }],
          options: { maxTokens: 80 },
        }),
      });
      assert.strictEqual(res.status, 200, `Local processing must succeed without cloud consent, got ${res.status}`);
    });

    await recordTest("6.2 Cloud egress / remote location strictly enforces Cloud AI consent", async () => {
      // User A (cloudAiConsent: false) attempting cloud processing via requireCloud flag
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          requireCloud: true,
          messages: [{ role: "user", content: "Cloud processing request" }],
          options: { maxTokens: 50 },
        }),
      });
      assert.strictEqual(res.status, 403, `Expected 403 Forbidden for unconsented user on cloud route, got ${res.status}`);
      const data = (await res.json()) as any;
      assert.strictEqual(data.code, "CLOUD_AI_CONSENT_REQUIRED");
    });

    await recordTest("6.3 User with Cloud AI consent succeeds on cloud egress request", async () => {
      // User B has cloudAiConsent: true
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          requireCloud: true,
          messages: [{ role: "user", content: "Hello from consented user" }],
          options: { maxTokens: 80 },
        }),
      });
      assert.strictEqual(res.status, 200, `Consented user should succeed on cloud route, got ${res.status}`);
    });

    // =============================================================
    // 7. Daily Quota & Rollback on Failure
    // =============================================================
    await recordTest("7.1 Successful request increments message count and records UsageEvent", async () => {
      const statusBefore = await OllamaQuotaService.getQuotaStatus(userB.id);

      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Short message" }],
          options: { maxTokens: 50 },
        }),
      });
      assert.strictEqual(res.status, 200);

      const statusAfter = await OllamaQuotaService.getQuotaStatus(userB.id);
      assert.strictEqual(
        statusAfter.usedToday,
        statusBefore.usedToday + 1,
        "Daily usage must increment exactly by 1 on success"
      );

      // Verify UsageEvent in database
      const event = await prisma.usageEvent.findFirst({
        where: { userId: userB.id, eventType: "OLLAMA_CHAT" },
        orderBy: { createdAt: "desc" },
      });
      assert.ok(event, "UsageEvent for OLLAMA_CHAT must be recorded");
      assert.strictEqual(event.units, 1);
    });

    await recordTest("7.2 Failed request does NOT consume user daily quota (rollback verified)", async () => {
      const statusBefore = await OllamaQuotaService.getQuotaStatus(userB.id);

      // Trigger intentional failure (unreachable host)
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          endpointUrl: "http://127.0.0.1:54321",
          messages: [{ role: "user", content: "Will fail" }],
        }),
      });
      assert.strictEqual(res.status, 503);

      const statusAfter = await OllamaQuotaService.getQuotaStatus(userB.id);
      assert.strictEqual(
        statusAfter.usedToday,
        statusBefore.usedToday,
        "Usage must NOT increment on failed requests (rollback required)"
      );

      // Verify failed telemetry event
      const failedEvent = await prisma.usageEvent.findFirst({
        where: { userId: userB.id, eventType: "OLLAMA_CHAT_FAILED" },
        orderBy: { createdAt: "desc" },
      });
      assert.ok(failedEvent, "UsageEvent for OLLAMA_CHAT_FAILED must be recorded");
      assert.strictEqual(failedEvent.units, 0);
    });

    await recordTest("7.3 Quota exhaustion strictly rejects with HTTP 429 when limit (20) is reached", async () => {
      const today = OllamaQuotaService.getTodayDateString();

      // Temporarily set usage to 20 (limit reached)
      await prisma.assistantDailyUsage.upsert({
        where: { userId_date: { userId: userB.id, date: today } },
        create: { userId: userB.id, date: today, messagesCount: 20 },
        update: { messagesCount: 20 },
      });

      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Exceeded quota" }],
        }),
      });

      assert.strictEqual(res.status, 429, `Expected 429 Too Many Requests, got ${res.status}`);
      const data = (await res.json()) as any;
      assert.strictEqual(data.code, "USAGE_LIMIT_REACHED");
      assert.strictEqual(data.limit, 20);

      // Reset back for subsequent tests
      await prisma.assistantDailyUsage.update({
        where: { userId_date: { userId: userB.id, date: today } },
        data: { messagesCount: 5 },
      });
    });

    // =============================================================
    // 8. Concurrent Quota Requests Safety (Row-Level Locking)
    // =============================================================
    await recordTest("8.1 Concurrent quota requests at limit boundary prevent race condition overshoots", async () => {
      const today = OllamaQuotaService.getTodayDateString();

      // Set userB exactly at 19 (only 1 remaining slot before 20)
      await prisma.assistantDailyUsage.update({
        where: { userId_date: { userId: userB.id, date: today } },
        data: { messagesCount: 19 },
      });

      // Test 5 concurrent atomic slot reservations at PostgreSQL transaction level
      const reservationPromises = [1, 2, 3, 4, 5].map(async () => {
        try {
          const ticket = await OllamaQuotaService.reserveQuotaSlot(userB.id, "qwen3:1.7b", "local");
          return { success: true, ticket };
        } catch (err: any) {
          return { success: false, error: err };
        }
      });

      const reservationResults = await Promise.all(reservationPromises);
      const successfulReservations = reservationResults.filter((r) => r.success);
      const rejectedReservations = reservationResults.filter((r) => !r.success);

      assert.strictEqual(
        successfulReservations.length,
        1,
        `Exactly 1 reservation should succeed when 1 slot remains, got ${successfulReservations.length}`
      );
      assert.strictEqual(
        rejectedReservations.length,
        4,
        `Exactly 4 reservations should be rejected with UsageLimitError, got ${rejectedReservations.length}`
      );

      // Verify the rejected errors are all 429 UsageLimitError
      for (const rej of rejectedReservations) {
        assert.strictEqual((rej.error as any).statusCode, 429);
        assert.strictEqual((rej.error as any).code, "USAGE_LIMIT_REACHED");
      }

      // Verify daily usage never exceeded 20
      const finalStatus = await OllamaQuotaService.getQuotaStatus(userB.id);
      assert.strictEqual(finalStatus.usedToday, 20, "Usage must never exceed limit of 20");
    });

    // =============================================================
    // 9. Tool Selection Allowlist & Security Checks
    // =============================================================
    await recordTest("9.1 Valid tool selection against allowlist returns verified execution mapping", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/tools/validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          toolId: "pdf_compress",
          params: { level: "high", documentId: "doc-123" },
        }),
      });
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as any;
      assert.strictEqual(data.success, true);
      assert.strictEqual(data.tool.toolId, "pdf_compress");
      assert.strictEqual(data.tool.endpoint, "POST /api/pdf/compress");
      assert.strictEqual(data.tool.isExecutable, true);
    });

    await recordTest("9.2 Reject invalid/unrecognized tool selection with 400", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/tools/validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          toolId: "arbitrary_shell_executor",
          params: { command: "rm -rf /" },
        }),
      });
      assert.strictEqual(res.status, 400);
      const data = (await res.json()) as any;
      assert.strictEqual(data.code, "UNRECOGNIZED_TOOL");
    });

    await recordTest("9.3 Reject dangerous parameters (command injection / path traversal) with 400", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/tools/validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          toolId: "pdf_merge",
          params: { title: "Test; rm -rf /; echo" },
        }),
      });
      assert.strictEqual(res.status, 400);
      const data = (await res.json()) as any;
      assert.strictEqual(data.code, "INVALID_PARAMETER_VALUE");
    });

    await recordTest("9.4 Full 74-tool catalog returns accurate verified breakdown", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/tools/catalog`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as any;
      assert.strictEqual(data.totalTools, 74, "Catalog must account for all 74 mobile tools");
      assert.ok(data.backendImplemented > 0, "Backend implemented tools must be > 0");
      assert.ok(data.clientSideOnly > 0, "Client side tools must be tracked");
    });

    // =============================================================
    // 10. Ollama Timeout Handling
    // =============================================================
    await recordTest("10.1 Timeout is enforced and returns HTTP 504 OLLAMA_TIMEOUT", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          timeoutMs: 1, // 1ms timeout guarantees abort
          messages: [{ role: "user", content: "Timeout test" }],
        }),
      });
      assert.strictEqual(res.status, 504, `Expected 504 Gateway Timeout, got ${res.status}`);
      const data = (await res.json()) as any;
      assert.strictEqual(data.code, "OLLAMA_TIMEOUT");
    });

    // =============================================================
    // 11. Model Unavailable Handling
    // =============================================================
    await recordTest("11.1 Requesting non-existent model returns HTTP 404 OLLAMA_MODEL_NOT_FOUND", async () => {
      const res = await fetch(`${baseUrl}/api/ollama/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          model: "nonexistent-model-xyz:999b",
          messages: [{ role: "user", content: "Model check" }],
        }),
      });
      assert.strictEqual(res.status, 404, `Expected 404 Not Found, got ${res.status}`);
      const data = (await res.json()) as any;
      assert.strictEqual(data.code, "OLLAMA_MODEL_NOT_FOUND");
    });

    // =============================================================
    // 12. Existing AI Integration Regression
    // =============================================================
    await recordTest("12.1 AiProviderManager maintains provider fallback and health reporting", async () => {
      const status = await AiProviderManager.getProviderStatus();
      assert.ok(status.configured, "Provider manager must report configured");
      assert.ok(status.activeProvider.length > 0, "Active provider must be non-empty");
    });

  } finally {
    // -------------------------------------------------------------
    // Cleanup Test Users and Records
    // -------------------------------------------------------------
    try {
      if (userA) {
        await prisma.usageEvent.deleteMany({ where: { userId: userA.id } });
        await prisma.assistantDailyUsage.deleteMany({ where: { userId: userA.id } });
        await prisma.consentAuditLog.deleteMany({ where: { userId: userA.id } });
        await prisma.refreshToken.deleteMany({ where: { userId: userA.id } });
        await prisma.user.delete({ where: { id: userA.id } });
      }
      if (userB) {
        await prisma.usageEvent.deleteMany({ where: { userId: userB.id } });
        await prisma.assistantDailyUsage.deleteMany({ where: { userId: userB.id } });
        await prisma.consentAuditLog.deleteMany({ where: { userId: userB.id } });
        await prisma.refreshToken.deleteMany({ where: { userId: userB.id } });
        await prisma.user.delete({ where: { id: userB.id } });
      }
    } catch (cleanupErr) {
      console.warn("Cleanup warning:", cleanupErr);
    }
    server.close();
  }

  // -------------------------------------------------------------
  // Test Summary Output
  // -------------------------------------------------------------
  console.log("\n==================== Test Summary ====================");
  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`Total: ${results.length} | Passed: ${passed} | Failed: ${failed}`);

  if (failed > 0) {
    console.error(`\n❌ ${failed} test(s) failed.`);
    process.exit(1);
  } else {
    console.log("All Ollama Integration Scenarios PASSED! 🚀\n");
  }
}

runOllamaTestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
