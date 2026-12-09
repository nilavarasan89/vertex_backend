import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { AssistantUsageService } from "../modules/assistant/services/assistant-usage.service";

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

async function runPhase2AssistantUsageTests() {
  console.log("================================================================================");
  console.log("  Vertex Docs — AI Agent Usage Limits & Voice Quotas Test Suite (Phase 2)");
  console.log("================================================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const userAEmail = `phase2-user-a-${Date.now()}@vertexdocs.test`;
  const userBEmail = `phase2-user-b-${Date.now()}@vertexdocs.test`;
  const testPassword = "Password123!";

  let tokenA = "";
  let tokenB = "";
  let userAId = "";
  let userBId = "";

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

    assert(!!tokenA && !!tokenB, "Failed to register test users");

    // -------------------------------------------------------------------------
    // Test 1: GET /api/assistant/usage returns default Free plan limits
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/usage`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const json: any = await res.json();
      assert(json.success === true, "Response success must be true");
      assert(json.data.plan === "FREE", `Expected plan FREE, got ${json.data.plan}`);
      assert(json.data.isPremium === false, "isPremium must be false for Free user");
      assert(json.data.dailyMessageLimit === 20, "Daily message limit must be 20");
      assert(json.data.messagesUsed === 0, "Initial messages used must be 0");
      assert(json.data.messagesRemaining === 20, "Initial messages remaining must be 20");
      assert(json.data.dailyVoiceMinutes === 5, "Daily voice minutes must be 5");
      assert(json.data.dailyWorkflows === 2, "Daily workflows limit must be 2");
      assert(json.data.dailySummaries === 3, "Daily summaries limit must be 3");
      assert(json.data.upgradeAvailable === true, "upgradeAvailable must be true for Free user");
      assert(typeof json.data.resetAt === "string", "resetAt must be valid timestamp string");

      results.push({
        name: "1. GET /api/assistant/usage defaults to Free plan limits",
        passed: true,
        details: `Plan: ${json.data.plan} | Messages: ${json.data.messagesRemaining}/20 | Voice: ${json.data.dailyVoiceMinutes} min`,
      });
    } catch (e: any) {
      results.push({ name: "1. GET /api/assistant/usage defaults to Free plan limits", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 2: POST /api/assistant/chat consumes quota and returns updated usage
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Merge my invoices into a single document",
        }),
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const json: any = await res.json();
      assert(json.success === true, "Chat response must be true");
      assert(json.data.usage !== undefined, "Chat response must include updated usage");
      assert(json.data.usage.messagesUsed === 1, `Messages used must be 1, got ${json.data.usage.messagesUsed}`);
      assert(json.data.usage.messagesRemaining === 19, `Messages remaining must be 19, got ${json.data.usage.messagesRemaining}`);

      results.push({
        name: "2. POST /api/assistant/chat increments usage and returns entitlement status",
        passed: true,
        details: `Used: ${json.data.usage.messagesUsed} | Remaining: ${json.data.usage.messagesRemaining}`,
      });
    } catch (e: any) {
      results.push({ name: "2. POST /api/assistant/chat increments usage and returns entitlement status", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 3: Voice Duration Accounting
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Compress this PDF file",
          voiceDurationSeconds: 120, // 2 minutes of speech
          inputType: "voice",
        }),
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const json: any = await res.json();
      assert(json.data.usage.messagesUsed === 2, `Messages used must be 2, got ${json.data.usage.messagesUsed}`);
      assert(json.data.usage.voiceMinutesUsed === 2, `Voice minutes used must be 2, got ${json.data.usage.voiceMinutesUsed}`);
      assert(json.data.usage.voiceMinutesRemaining === 3, `Voice minutes remaining must be 3, got ${json.data.usage.voiceMinutesRemaining}`);

      results.push({
        name: "3. Voice recognition duration accounting (minutes consumed and remaining)",
        passed: true,
        details: `Voice used: ${json.data.usage.voiceMinutesUsed} min | Voice remaining: ${json.data.usage.voiceMinutesRemaining} min`,
      });
    } catch (e: any) {
      results.push({ name: "3. Voice recognition duration accounting (minutes consumed and remaining)", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 4: Free Plan Quota Exhaustion triggers HTTP 429 USAGE_LIMIT_REACHED
    // -------------------------------------------------------------------------
    try {
      const today = AssistantUsageService.getTodayDateString();
      // Fast-forward usage to limit (20 messages)
      await prisma.assistantDailyUsage.update({
        where: { userId_date: { userId: userAId, date: today } },
        data: { messagesCount: 20 },
      });

      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ message: "What tools do you have?" }),
      });

      assert(res.status === 429, `Expected HTTP 429, got ${res.status}`);
      const json: any = await res.json();
      assert(json.code === "USAGE_LIMIT_REACHED", `Expected code USAGE_LIMIT_REACHED, got ${json.code}`);
      assert(json.limitType === "messages", `Expected limitType messages, got ${json.limitType}`);
      assert(json.used === 20, `Expected used 20, got ${json.used}`);
      assert(json.limit === 20, `Expected limit 20, got ${json.limit}`);
      assert(json.upgradeAvailable === true, "upgradeAvailable must be true");
      assert(typeof json.resetAt === "string", "resetAt must be included in error payload");

      results.push({
        name: "4. Daily AI message quota limit enforcement (HTTP 429 USAGE_LIMIT_REACHED)",
        passed: true,
        details: `Code: ${json.code} | Used: ${json.used}/${json.limit} | Upgrade Available: ${json.upgradeAvailable}`,
      });
    } catch (e: any) {
      results.push({ name: "4. Daily AI message quota limit enforcement (HTTP 429 USAGE_LIMIT_REACHED)", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 5: Voice Duration Quota Exhaustion
    // -------------------------------------------------------------------------
    try {
      const today = AssistantUsageService.getTodayDateString();
      // Reset messages to 10 so message limit does not block, but voice seconds = 290s
      await prisma.assistantDailyUsage.update({
        where: { userId_date: { userId: userAId, date: today } },
        data: { messagesCount: 10, voiceSeconds: 290 },
      });

      // Request with 30s voice duration (290 + 30 = 320s > 300s limit)
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          message: "Translate document",
          voiceDurationSeconds: 30,
          inputType: "voice",
        }),
      });

      assert(res.status === 429, `Expected HTTP 429 for voice exhaustion, got ${res.status}`);
      const json: any = await res.json();
      assert(json.code === "USAGE_LIMIT_REACHED", "Code must be USAGE_LIMIT_REACHED");
      assert(json.limitType === "voice_minutes", `Expected limitType voice_minutes, got ${json.limitType}`);

      results.push({
        name: "5. Voice input quota limit enforcement (5 minutes max on Free plan)",
        passed: true,
        details: `Rejected exceeding request with code: ${json.code} (Limit Type: ${json.limitType})`,
      });
    } catch (e: any) {
      results.push({ name: "5. Voice input quota limit enforcement (5 minutes max on Free plan)", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 6: Multi-Tenant Quota Isolation (User B unaffected by User A's limit)
    // -------------------------------------------------------------------------
    try {
      const resB = await fetch(`${baseUrl}/assistant/usage`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert(resB.status === 200, `Expected 200 for User B, got ${resB.status}`);
      const jsonB: any = await resB.json();
      assert(jsonB.data.messagesUsed === 0, `User B should have 0 messages used, got ${jsonB.data.messagesUsed}`);
      assert(jsonB.data.messagesRemaining === 20, "User B should retain 20 remaining messages");

      const chatB = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({ message: "Merge PDFs" }),
      });
      assert(chatB.status === 200, `User B chat must succeed with 200, got ${chatB.status}`);

      results.push({
        name: "6. Multi-tenant quota isolation between distinct users",
        passed: true,
        details: "User A exhaustion does not impact User B's fresh quotas",
      });
    } catch (e: any) {
      results.push({ name: "6. Multi-tenant quota isolation between distinct users", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 7: Premium Upgrade immediately unlocks 200 messages & 60 min voice
    // -------------------------------------------------------------------------
    try {
      const now = new Date();
      const expiry = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

      // Upgrade User A to PRO_MONTHLY
      await prisma.user.update({
        where: { id: userAId },
        data: {
          storagePlan: "PRO_MONTHLY",
          subscriptionStatus: "ACTIVE",
          subscriptionExpiresAt: expiry,
          storageQuotaBytes: BigInt(5368709120),
        },
      });

      const res = await fetch(`${baseUrl}/assistant/usage`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const json: any = await res.json();
      assert(json.data.plan === "PRO_MONTHLY", `Expected plan PRO_MONTHLY, got ${json.data.plan}`);
      assert(json.data.isPremium === true, "isPremium must be true for upgraded user");
      assert(json.data.dailyMessageLimit === 200, `Daily message limit must be 200, got ${json.data.dailyMessageLimit}`);
      assert(json.data.dailyVoiceMinutes === 60, `Daily voice minutes must be 60, got ${json.data.dailyVoiceMinutes}`);
      assert(json.data.dailySummaries === 50, `Daily summaries must be 50, got ${json.data.dailySummaries}`);
      assert(json.data.dailyWorkflows === 30, `Daily workflows must be 30, got ${json.data.dailyWorkflows}`);
      assert(json.data.upgradeAvailable === false, "upgradeAvailable must be false for Pro user");

      // User A can now execute chat requests beyond 20
      const chatRes = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ message: "Summarize this research paper" }),
      });
      assert(chatRes.status === 200, `Pro user chat must succeed, got ${chatRes.status}`);

      results.push({
        name: "7. Premium plan upgrade unlocks 200 messages, 60 min voice, 50 summaries",
        passed: true,
        details: `Plan: ${json.data.plan} | Limit: ${json.data.dailyMessageLimit} msgs | Voice: ${json.data.dailyVoiceMinutes} min`,
      });
    } catch (e: any) {
      results.push({ name: "7. Premium plan upgrade unlocks 200 messages, 60 min voice, 50 summaries", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 8: Subscription Expiration Downgrade Handling
    // -------------------------------------------------------------------------
    try {
      const pastDate = new Date(Date.now() - 3600000); // 1 hour ago
      await prisma.user.update({
        where: { id: userAId },
        data: {
          subscriptionExpiresAt: pastDate,
        },
      });

      // Checking usage should detect expiration and revert to Free
      const usageStatus = await AssistantUsageService.getUsageStatus(userAId);
      assert(usageStatus.plan === "FREE", `Expected plan FREE on expiration, got ${usageStatus.plan}`);
      assert(usageStatus.isPremium === false, "isPremium must revert to false");
      assert(usageStatus.dailyMessageLimit === 20, "Limit must revert to 20");

      results.push({
        name: "8. Expired subscription auto-downgrades to Free plan limits",
        passed: true,
        details: "Expired subscription detected and safely downgraded to Free tier",
      });
    } catch (e: any) {
      results.push({ name: "8. Expired subscription auto-downgrades to Free plan limits", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 9: Safety Execution Limit: Large File Rejection (>25MB)
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          message: "Analyze this massive document",
          documentContext: {
            fileName: "oversized_archive.pdf",
            sizeBytes: 30 * 1024 * 1024, // 30MB
          },
        }),
      });

      assert(res.status === 400, `Expected 400 for file > 25MB, got ${res.status}`);
      const json: any = await res.json();
      assert(json.message.includes("25MB"), "Error message must indicate 25MB safety limit");

      results.push({
        name: "9. Agent safety execution limit: Rejects files > 25MB with HTTP 400",
        passed: true,
        details: `Properly blocked oversized file: ${json.message}`,
      });
    } catch (e: any) {
      results.push({ name: "9. Agent safety execution limit: Rejects files > 25MB with HTTP 400", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 10: Safety Execution Limit: Max 5 Workflow Steps Capped
    // -------------------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          message: "Scan receipts, merge them, compress the file, watermark it, protect it, and sign it",
        }),
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const json: any = await res.json();
      assert(
        json.data.workflowSteps.length <= 5,
        `Workflow steps must not exceed safety cap of 5, got ${json.data.workflowSteps.length}`
      );

      results.push({
        name: "10. Agent safety execution limit: Workflow steps bounded to max 5 steps",
        passed: true,
        details: `Capped steps at safe limit: ${json.data.workflowSteps.length} steps`,
      });
    } catch (e: any) {
      results.push({ name: "10. Agent safety execution limit: Workflow steps bounded to max 5 steps", passed: false, error: e.message });
    }

    // -------------------------------------------------------------------------
    // Test 11: Daily Quota Reset Logic
    // -------------------------------------------------------------------------
    try {
      const resetTimestamp = AssistantUsageService.getResetTimestamp();
      const now = new Date();
      assert(resetTimestamp.getTime() > now.getTime(), "Reset timestamp must be in future");
      assert(resetTimestamp.getUTCHours() === 0, "Reset time must be midnight UTC");
      assert(resetTimestamp.getUTCMinutes() === 0, "Reset minute must be 0");

      results.push({
        name: "11. Daily quota reset timestamp calculation (Midnight UTC)",
        passed: true,
        details: `Next reset: ${resetTimestamp.toISOString()}`,
      });
    } catch (e: any) {
      results.push({ name: "11. Daily quota reset timestamp calculation (Midnight UTC)", passed: false, error: e.message });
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
  console.log("  PHASE 2 TEST EXECUTION SUMMARY");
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

runPhase2AssistantUsageTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
