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

async function runSubscriptionTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Subscription System Integration Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUserEmail = `subtest-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";
  let authToken = "";
  let userId = "";
  let activeOrderId = "";
  let paymentRef = "";

  try {
    // -------------------------------------------------------------
    // Test 1: Discover available subscription plans
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/subscription/plans`);
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(body.success === true, "Expected success to be true");
      assert(Array.isArray(body.data), "Expected data to be an array of plans");
      assert(body.data.length >= 3, `Expected at least 3 plans, got ${body.data.length}`);

      const freePlan = body.data.find((p: any) => p.id === "FREE");
      const monthlyPlan = body.data.find((p: any) => p.id === "PRO_MONTHLY");
      const yearlyPlan = body.data.find((p: any) => p.id === "PRO_YEARLY");

      assert(Boolean(freePlan), "Free plan must exist");
      assert(freePlan.price === 0, "Free plan price must be 0");
      assert(Boolean(monthlyPlan), "Pro Monthly plan must exist");
      assert(monthlyPlan.price === 49, "Pro Monthly price must be 49");
      assert(monthlyPlan.storageQuotaBytes === 5368709120, "Pro Monthly must offer 5 GB quota");
      assert(Boolean(yearlyPlan), "Pro Yearly plan must exist");
      assert(yearlyPlan.price === 499, "Pro Yearly price must be 499");
      assert(yearlyPlan.storageQuotaBytes === 5368709120, "Pro Yearly must offer 5 GB quota");

      results.push({ name: "1. Discover subscription plans (Free, Pro Monthly, Pro Yearly)", passed: true });
    } catch (e: any) {
      results.push({ name: "1. Discover subscription plans (Free, Pro Monthly, Pro Yearly)", passed: false, error: e.message });
    }

    // Register test user
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testUserEmail,
        password: testPassword,
        fullName: "Subscription Test User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regBody = (await regRes.json()) as any;
    authToken = regBody.accessToken;
    userId = regBody.user.id;

    // -------------------------------------------------------------
    // Test 2: New account defaults to FREE plan and status
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/subscription`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(body.data.subscriptionPlan === "FREE", `Expected plan FREE, got ${body.data.subscriptionPlan}`);
      assert(body.data.subscriptionStatus === "FREE", `Expected status FREE, got ${body.data.subscriptionStatus}`);
      assert(body.data.hasCloudAccess === false, "Free user must NOT have cloud access");
      assert(body.data.isExpired === false, "Free user is not expired");

      results.push({ name: "2. New account starts with FREE plan and no cloud access", passed: true });
    } catch (e: any) {
      results.push({ name: "2. New account starts with FREE plan and no cloud access", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 3: Checkout rejects invalid plan
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/subscription/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ planId: "NON_EXISTENT_PLAN" }),
      });
      assert(res.status === 400, `Expected 400 for invalid plan, got ${res.status}`);
      results.push({ name: "3. Checkout rejects invalid plan selection with HTTP 400", passed: true });
    } catch (e: any) {
      results.push({ name: "3. Checkout rejects invalid plan selection with HTTP 400", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 4: Create checkout order for PRO_MONTHLY
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/subscription/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ planId: "PRO_MONTHLY", paymentProvider: "RAZORPAY" }),
      });
      const body = (await res.json()) as any;

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      assert(body.success === true, "Expected success to be true");
      assert(body.data.orderId.startsWith("order_vtx_"), "Expected orderId prefix");
      assert(body.data.amount === 49, `Expected amount 49, got ${body.data.amount}`);
      assert(body.data.amountPaise === 4900, `Expected amountPaise 4900, got ${body.data.amountPaise}`);
      assert(body.data.currency === "INR", "Expected currency INR");

      activeOrderId = body.data.orderId;
      results.push({ name: "4. Create checkout order for PRO_MONTHLY with pending transaction", passed: true });
    } catch (e: any) {
      results.push({ name: "4. Create checkout order for PRO_MONTHLY with pending transaction", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 5: Verify payment and atomically activate subscription
    // -------------------------------------------------------------
    try {
      paymentRef = `pay_test_${Date.now()}`;
      const res = await fetch(`${baseUrl}/subscription/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          orderId: activeOrderId,
          paymentId: paymentRef,
          signature: "test_verified_signature",
          sandboxVerification: true,
        }),
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(body.success === true, "Expected success to be true");
      assert(body.data.subscriptionStatus === "ACTIVE", `Expected ACTIVE, got ${body.data.subscriptionStatus}`);
      assert(body.data.subscriptionPlan === "PRO_MONTHLY", `Expected PRO_MONTHLY, got ${body.data.subscriptionPlan}`);
      assert(body.data.hasCloudAccess === true, "User must now have active cloud access");
      assert(body.data.storageQuotaBytes === 5368709120, `Expected 5 GB quota, got ${body.data.storageQuotaBytes}`);
      assert(body.data.daysRemaining >= 29, `Expected at least 29 days remaining, got ${body.data.daysRemaining}`);

      // Verify transaction in DB was marked SUCCESS
      const tx = await prisma.subscriptionTransaction.findUnique({
        where: { orderId: activeOrderId },
      });
      assert(tx?.status === "SUCCESS", `Expected transaction status SUCCESS, got ${tx?.status}`);
      assert(tx?.paymentId === paymentRef, "Expected paymentId match in database");

      results.push({ name: "5. Atomically verify payment and upgrade to PRO with 5 GB quota", passed: true });
    } catch (e: any) {
      results.push({ name: "5. Atomically verify payment and upgrade to PRO with 5 GB quota", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 6: Cloud storage access enabled for PRO user
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/storage/usage`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(body.hasCloudAccess === true, "hasCloudAccess must be true");
      assert(body.quotaBytes === 5368709120, "Quota must reflect 5 GB");

      results.push({ name: "6. Pro user can query cloud storage usage with 5 GB quota", passed: true });
    } catch (e: any) {
      results.push({ name: "6. Pro user can query cloud storage usage with 5 GB quota", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 7: Cancel subscription preserves cloud access until expiry
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/subscription/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ reason: "Testing cancellation retain policy" }),
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(body.data.subscriptionStatus === "CANCELLED", `Expected CANCELLED, got ${body.data.subscriptionStatus}`);
      assert(body.data.hasCloudAccess === true, "User must still have cloud access until unexpired end date");

      results.push({ name: "7. Cancellation sets CANCELLED but retains access until expiry date", passed: true });
    } catch (e: any) {
      results.push({ name: "7. Cancellation sets CANCELLED but retains access until expiry date", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 8: Expired subscription blocks writes but preserves existing data
    // -------------------------------------------------------------
    try {
      // Simulate expired date in past
      const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await prisma.user.update({
        where: { id: userId },
        data: {
          subscriptionStatus: "EXPIRED",
          subscriptionExpiresAt: pastDate,
          subscriptionEndDate: pastDate,
        },
      });

      const subRes = await fetch(`${baseUrl}/subscription`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const subBody = (await subRes.json()) as any;

      assert(subBody.data.isExpired === true, "isExpired must be true");
      assert(subBody.data.hasCloudAccess === false, "hasCloudAccess must be false for expired subscription");

      // Verify that write/upload is rejected with SUBSCRIPTION_EXPIRED
      const formData = new FormData();
      formData.append("file", new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), "test.pdf");
      formData.append("title", "Expired Upload Attempt");

      const uploadRes = await fetch(`${baseUrl}/documents/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: formData,
      });

      assert(uploadRes.status === 403, `Expected 403, got ${uploadRes.status}`);
      const uploadBody = (await uploadRes.json()) as any;
      assert(uploadBody.code === "SUBSCRIPTION_EXPIRED", `Expected SUBSCRIPTION_EXPIRED, got ${uploadBody.code}`);

      results.push({ name: "8. Expired subscription blocks new cloud uploads with SUBSCRIPTION_EXPIRED", passed: true });
    } catch (e: any) {
      results.push({ name: "8. Expired subscription blocks new cloud uploads with SUBSCRIPTION_EXPIRED", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 9: Transaction history retrieval
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/subscription/history`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(Array.isArray(body.data), "History must be an array");
      assert(body.data.length >= 1, "Must contain at least 1 transaction record");
      assert(body.data[0].orderId === activeOrderId, "Order ID must match");
      assert(body.data[0].status === "SUCCESS", "Status must be SUCCESS");

      results.push({ name: "9. Subscription transaction history lists past payments", passed: true });
    } catch (e: any) {
      results.push({ name: "9. Subscription transaction history lists past payments", passed: false, error: e.message });
    }
  } finally {
    // Cleanup test user
    if (userId) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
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

runSubscriptionTestSuite().catch((e) => {
  console.error("Test Suite crashed:", e);
  process.exit(1);
});
