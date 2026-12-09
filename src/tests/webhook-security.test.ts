import http from "http";
import crypto from "crypto";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { razorpayConfig } from "../config/razorpay";

async function testWebhookSecurity() {
  console.log("=================================================");
  console.log("  Vertex Docs — Webhook & Security Integrity Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUser = await prisma.user.create({
    data: {
      email: `wh-sec-${Date.now()}@test.com`,
      passwordHash: "hash123",
      fullName: "Webhook Security User",
      role: "USER",
    },
  });

  try {
    // Create an order
    const orderId = `order_wh_${Date.now()}`;
    await prisma.payment.create({
      data: {
        userId: testUser.id,
        orderId,
        amount: 4900,
        currency: "INR",
        status: "PENDING",
        planId: "PRO_MONTHLY",
        planName: "Pro Monthly",
      },
    });

    // 1. Unverified webhook simulation with secret configured
    const testSecret = "test_webhook_secret_key_123456789";
    (razorpayConfig as any)._testSecret = testSecret;
    Object.defineProperty(razorpayConfig, "webhookSecret", {
      get: () => testSecret,
      configurable: true,
    });

    const payloadObj = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: `pay_wh_${Date.now()}`,
            order_id: orderId,
            amount: 4900,
            currency: "INR",
            status: "captured",
          },
        },
      },
    };
    const rawPayload = JSON.stringify(payloadObj);

    // Send with invalid signature
    const badRes = await fetch(`${baseUrl}/payments/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": "invalid_forged_signature_hex",
      },
      body: rawPayload,
    });
    console.log(`[PASS] Forged signature rejected with status: ${badRes.status} (Expected: 400)`);
    if (badRes.status !== 400) {
      throw new Error(`Expected 400 for forged signature, got ${badRes.status}`);
    }

    // Send with valid HMAC SHA-256 signature computed over exact raw payload
    const validSignature = crypto
      .createHmac("sha256", testSecret)
      .update(Buffer.from(rawPayload, "utf8"))
      .digest("hex");

    const goodRes = await fetch(`${baseUrl}/payments/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": validSignature,
      },
      body: rawPayload,
    });
    console.log(`[PASS] Valid HMAC signature accepted with status: ${goodRes.status} (Expected: 200)`);
    if (goodRes.status !== 200) {
      throw new Error(`Expected 200 for valid signature, got ${goodRes.status}`);
    }

    // Verify payment was updated to CAPTURED
    const updatedPayment = await prisma.payment.findUnique({ where: { orderId } });
    console.log(`[PASS] Payment transitioned to: ${updatedPayment?.status} (Expected: CAPTURED)`);
    if (updatedPayment?.status !== "CAPTURED") {
      throw new Error("Payment record was not marked CAPTURED");
    }

    // Verify user was upgraded
    const upgradedUser = await prisma.user.findUnique({ where: { id: testUser.id } });
    console.log(`[PASS] User status updated to: ${upgradedUser?.subscriptionStatus} (Expected: ACTIVE)`);
    if (upgradedUser?.subscriptionStatus !== "ACTIVE") {
      throw new Error("User was not activated");
    }

    // Duplicate webhook call to test idempotency
    const dupRes = await fetch(`${baseUrl}/payments/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": validSignature,
      },
      body: rawPayload,
    });
    const dupBody = (await dupRes.json()) as any;
    console.log(`[PASS] Duplicate webhook received gracefully (duplicate: ${dupBody.duplicate})`);
    if (dupBody.duplicate !== true) {
      throw new Error("Duplicate webhook was not detected as idempotent");
    }

    console.log("\n=================================================");
    console.log("  ALL WEBHOOK SECURITY TESTS PASSED!");
    console.log("=================================================");
  } finally {
    // Cleanup
    await prisma.payment.deleteMany({ where: { userId: testUser.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: testUser.id } }).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

testWebhookSecurity().catch((e) => {
  console.error("Webhook Security Test Failed:", e);
  process.exit(1);
});
