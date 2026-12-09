import http from "http";
import crypto from "crypto";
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

async function runPaymentTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Razorpay Payment System Integration Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const user1Email = `payuser1-${Date.now()}@example.com`;
  const user2Email = `payuser2-${Date.now()}@example.com`;
  const password = "SecurePassword123!";

  let token1 = "";
  let user1Id = "";
  let token2 = "";
  let user2Id = "";

  let user1OrderId = "";
  let user1PaymentDbId = "";

  try {
    // Register User 1
    const u1Res = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user1Email, password, fullName: "User One" }),
    });
    const u1Data = (await u1Res.json()) as any;
    token1 = u1Data.accessToken;
    user1Id = u1Data.user.id;

    // Register User 2
    const u2Res = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user2Email, password, fullName: "User Two" }),
    });
    const u2Data = (await u2Res.json()) as any;
    token2 = u2Data.accessToken;
    user2Id = u2Data.user.id;

    // -------------------------------------------------------------
    // Test 1: Unauthenticated create-order must return 401
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/payments/create-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: "PRO_MONTHLY" }),
      });
      assert(res.status === 401, `Expected 401, got ${res.status}`);
      results.push({ name: "1. Unauthenticated /payments/create-order returns 401", passed: true });
    } catch (e: any) {
      results.push({ name: "1. Unauthenticated /payments/create-order returns 401", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 2: Invalid plan selection must return 400
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/payments/create-order`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({ planId: "INVALID_PLAN" }),
      });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      results.push({ name: "2. Reject invalid plan selection with 400", passed: true });
    } catch (e: any) {
      results.push({ name: "2. Reject invalid plan selection with 400", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 3: Authenticated create-order calculates amount server-side & stores PENDING record
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/payments/create-order`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({ planId: "PRO_MONTHLY" }),
      });
      const body = (await res.json()) as any;

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      assert(body.success === true, "Expected success: true");
      assert(body.data.amount === 4900, `Expected 4900 paise, got ${body.data.amount}`);
      assert(body.data.amountRupees === 49, `Expected 49 rupees, got ${body.data.amountRupees}`);
      assert(body.data.currency === "INR", "Expected currency INR");
      assert(Boolean(body.data.orderId), "orderId must be non-empty");

      user1OrderId = body.data.orderId;

      // Verify database record
      const dbPayment = await prisma.payment.findUnique({
        where: { orderId: user1OrderId },
      });
      assert(Boolean(dbPayment), "Payment record must exist in DB");
      assert(dbPayment?.status === "PENDING", `Expected status PENDING, got ${dbPayment?.status}`);
      assert(dbPayment?.userId === user1Id, "Payment must be linked to User 1");
      assert(dbPayment?.amount === 4900, "Amount must match 4900 paise");

      user1PaymentDbId = dbPayment!.id;
      results.push({ name: "3. Server creates order and saves PENDING payment record", passed: true });
    } catch (e: any) {
      results.push({ name: "3. Server creates order and saves PENDING payment record", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 4: Cross-user verification prevention (User 2 attempts to verify User 1's order)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/payments/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token2}`,
        },
        body: JSON.stringify({
          orderId: user1OrderId,
          paymentId: "pay_attacker_attempt",
          signature: "dummy_sig",
          sandboxVerification: true,
        }),
      });
      assert(res.status === 403, `Expected 403 Forbidden for cross-user verify, got ${res.status}`);
      results.push({ name: "4. Cross-user verification attempt blocked with HTTP 403", passed: true });
    } catch (e: any) {
      results.push({ name: "4. Cross-user verification attempt blocked with HTTP 403", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 5: Verify payment activates plan and marks status CAPTURED
    // -------------------------------------------------------------
    try {
      const paymentId = `pay_test_${Date.now()}`;
      const res = await fetch(`${baseUrl}/payments/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({
          orderId: user1OrderId,
          paymentId,
          signature: "verified_test_sig",
          sandboxVerification: true,
        }),
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(body.success === true, "Expected success: true");
      assert(body.data.payment.status === "CAPTURED", `Expected CAPTURED, got ${body.data.payment.status}`);
      assert(body.data.subscription.status === "ACTIVE", "Expected subscription ACTIVE");
      assert(body.data.subscription.hasCloudAccess === true, "User must have cloud access");
      assert(body.data.subscription.storageQuotaBytes === 5368709120, "Quota must be 5 GB");

      // Verify database
      const dbPayment = await prisma.payment.findUnique({
        where: { orderId: user1OrderId },
      });
      assert(dbPayment?.status === "CAPTURED", "DB payment status must be CAPTURED");
      assert(dbPayment?.paymentId === paymentId, "DB paymentId must match");

      results.push({ name: "5. Verify payment atomically activates PRO plan and updates status to CAPTURED", passed: true });
    } catch (e: any) {
      results.push({ name: "5. Verify payment atomically activates PRO plan and updates status to CAPTURED", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 6: Duplicate payment verification is idempotent
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/payments/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({
          orderId: user1OrderId,
          paymentId: "pay_test_duplicate",
          signature: "duplicate_sig",
          sandboxVerification: true,
        }),
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200 for idempotent verify, got ${res.status}`);
      assert(body.data.payment.status === "CAPTURED", "Status must remain CAPTURED");
      results.push({ name: "6. Duplicate payment verification is idempotent", passed: true });
    } catch (e: any) {
      results.push({ name: "6. Duplicate payment verification is idempotent", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 7: Payment history returns only authenticated user's records
    // -------------------------------------------------------------
    try {
      // User 1 history
      const u1HistRes = await fetch(`${baseUrl}/payments/history`, {
        headers: { Authorization: `Bearer ${token1}` },
      });
      const u1Hist = (await u1HistRes.json()) as any;
      assert(u1HistRes.status === 200, "User 1 history status 200");
      assert(Array.isArray(u1Hist.data), "History must be an array");
      assert(u1Hist.data.length >= 1, "User 1 must have at least 1 payment");
      assert(u1Hist.data[0].orderId === user1OrderId, "Order ID must match user 1");

      // User 2 history must be empty (User 2 has made no purchases)
      const u2HistRes = await fetch(`${baseUrl}/payments/history`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      const u2Hist = (await u2HistRes.json()) as any;
      assert(u2HistRes.status === 200, "User 2 history status 200");
      assert(u2Hist.data.length === 0, `User 2 history must be empty, got ${u2Hist.data.length}`);

      results.push({ name: "7. Payment history strictly isolates records by authenticated user", passed: true });
    } catch (e: any) {
      results.push({ name: "7. Payment history strictly isolates records by authenticated user", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 8: Cross-user access to single payment details is blocked
    // -------------------------------------------------------------
    try {
      // Owner (User 1) can fetch
      const ownRes = await fetch(`${baseUrl}/payments/${user1PaymentDbId}`, {
        headers: { Authorization: `Bearer ${token1}` },
      });
      assert(ownRes.status === 200, `Owner fetch expected 200, got ${ownRes.status}`);

      // Other user (User 2) is blocked
      const otherRes = await fetch(`${baseUrl}/payments/${user1PaymentDbId}`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      assert(otherRes.status === 404, `Cross-user fetch expected 404, got ${otherRes.status}`);

      results.push({ name: "8. Single payment retrieval enforces ownership checks", passed: true });
    } catch (e: any) {
      results.push({ name: "8. Single payment retrieval enforces ownership checks", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 9: Webhook processing
    // -------------------------------------------------------------
    try {
      // Create a new order for webhook simulation
      const orderRes = await fetch(`${baseUrl}/payments/create-order`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token2}`,
        },
        body: JSON.stringify({ planId: "PRO_YEARLY" }),
      });
      const orderBody = (await orderRes.json()) as any;
      const u2OrderId = orderBody.data.orderId;

      // Simulate webhook payment.captured
      const webhookPayload = {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: `pay_webhook_${Date.now()}`,
              order_id: u2OrderId,
              amount: 49900,
              currency: "INR",
              status: "captured",
              method: "upi",
            },
          },
        },
      };

      const whRes = await fetch(`${baseUrl}/payments/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(webhookPayload),
      });

      assert(whRes.status === 200, `Webhook expected 200, got ${whRes.status}`);

      // Verify User 2 was activated via webhook
      const u2User = await prisma.user.findUnique({ where: { id: user2Id } });
      assert(u2User?.subscriptionStatus === "ACTIVE", `Expected ACTIVE, got ${u2User?.subscriptionStatus}`);
      assert(u2User?.storagePlan === "PRO_YEARLY", `Expected PRO_YEARLY, got ${u2User?.storagePlan}`);

      // Verify payment status is CAPTURED in DB
      const u2Payment = await prisma.payment.findUnique({ where: { orderId: u2OrderId } });
      assert(u2Payment?.status === "CAPTURED", "Expected CAPTURED in DB");

      // Verify duplicate webhook handling is idempotent
      const whDupRes = await fetch(`${baseUrl}/payments/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(webhookPayload),
      });
      const whDupBody = (await whDupRes.json()) as any;
      assert(whDupRes.status === 200, "Duplicate webhook expected 200");
      assert(whDupBody.duplicate === true, "Expected duplicate: true");

      results.push({ name: "9. Webhook idempotently processes payment.captured and activates plan", passed: true });
    } catch (e: any) {
      results.push({ name: "9. Webhook idempotently processes payment.captured and activates plan", passed: false, error: e.message });
    }
  } finally {
    // Cleanup test users and payment records
    if (user1Id) {
      await prisma.payment.deleteMany({ where: { userId: user1Id } }).catch(() => {});
      await prisma.user.delete({ where: { id: user1Id } }).catch(() => {});
    }
    if (user2Id) {
      await prisma.payment.deleteMany({ where: { userId: user2Id } }).catch(() => {});
      await prisma.user.delete({ where: { id: user2Id } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Summary
  console.log("-------------------------------------------------");
  let allPassed = true;
  for (const r of results) {
    if (r.passed) {
      console.log(`  [PASS] ${r.name}`);
    } else {
      allPassed = false;
      console.log(`  [FAIL] ${r.name} -> ${r.error}`);
    }
  }
  console.log("-------------------------------------------------");

  if (!allPassed) {
    process.exit(1);
  }
}

runPaymentTestSuite().catch((e) => {
  console.error("Test Suite crashed:", e);
  process.exit(1);
});
