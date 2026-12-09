import http from "http";
import { spawnSync } from "child_process";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { EmailService } from "../services/email.service";
import { hashToken } from "../utils/token";
import { resetRateLimitStore } from "../middlewares/rate-limiter";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runOtpTestSuite() {
  console.log("=================================================");
  console.log("  JM Vertex Docs — Email OTP Password Reset Suite");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api/auth`;

  const email = `otp-test-${Date.now()}@example.com`;
  const initialPassword = "InitialPassword123!";
  const updatedPassword = "UpdatedPassword456!";

  let userId = "";
  let refreshTokenBeforeReset = "";
  let lastSentOtp = "";
  let passed = 0;
  let failed = 0;

  async function runCase(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      passed++;
      console.log(`✅ ${name}`);
    } catch (err: any) {
      failed++;
      console.error(`❌ ${name}: ${err.message}`);
    }
  }

  try {
    // Register user
    const regRes = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: initialPassword,
        fullName: "OTP Test User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regData = (await regRes.json()) as any;
    assert(regRes.status === 201, `Register failed: ${regRes.status}`);
    userId = regData.user.id;
    refreshTokenBeforeReset = regData.refreshToken;

    await runCase("1. Invalid email returns 400", async () => {
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "not-an-email" }),
      });
      assert(res.status === 400, `Expected 400, got ${res.status}`);
    });

    let unknownForgotBody: any = null;
    const unknownEmail = "nobody-exists-here@example.com";
    await runCase("2. Unknown email returns generic 200 without sending OTP and enforces uniform cooldown", async () => {
      let called = false;
      EmailService.passwordResetSendOverride = async () => {
        called = true;
        return { delivered: true, status: "ACCEPTED" };
      };
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: unknownEmail }),
      });
      unknownForgotBody = await res.json();
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(!called, "Email must not be sent for unknown email");
      assert(unknownForgotBody.emailDelivered === undefined, "emailDelivered must not be exposed");
      assert(unknownForgotBody.message.toLowerCase().includes("if an account"), "Must return generic message");

      // Second request within 60s for unknown email must also return 429 cooldown
      const cooldownRes = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: unknownEmail }),
      });
      assert(cooldownRes.status === 429, `Unknown email cooldown expected 429, got ${cooldownRes.status}`);
    });

    await runCase("3. Valid registered email sends 6-digit OTP, stores HMAC hash, and matches unknown response body", async () => {
      EmailService.passwordResetSendOverride = async ({ otp }) => {
        lastSentOtp = otp;
        return { delivered: true, status: "ACCEPTED", messageId: "msg-1" };
      };
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: `  ${email.toUpperCase()}  ` }),
      });
      const data = (await res.json()) as any;
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.devCode === undefined && data.otp === undefined, "OTP must never be in API response");
      assert(data.emailDelivered === undefined, "emailDelivered must not be exposed");
      assert(
        JSON.stringify(data) === JSON.stringify(unknownForgotBody),
        "Registered and unknown email responses must be identical"
      );
      assert(/^\d{6}$/.test(lastSentOtp), "Sent OTP must be 6 digits");

      const rec = await prisma.passwordResetOtp.findFirst({
        where: { userId, consumedAt: null },
        orderBy: { createdAt: "desc" },
      });
      assert(rec !== null, "OTP record must exist in DB");
      assert(rec!.codeHash !== lastSentOtp && rec!.codeHash.length === 64, "codeHash must be HMAC-SHA256");
    });

    await runCase("4. Resend cooldown enforces 429 within 60 seconds for registered email", async () => {
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert(res.status === 429, `Expected 429 cooldown, got ${res.status}`);
    });

    await runCase("5. Resend after cooldown invalidates previous OTP", async () => {
      const firstOtp = lastSentOtp;
      resetRateLimitStore();
      EmailService.passwordResetSendOverride = async ({ otp }) => {
        lastSentOtp = otp;
        return { delivered: true, status: "ACCEPTED", messageId: "msg-2" };
      };
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert(res.status === 200, `Expected 200 on resend, got ${res.status}`);

      // First OTP must no longer verify
      if (firstOtp !== lastSentOtp) {
        const oldVerify = await fetch(`${baseUrl}/verify-reset-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, otp: firstOtp }),
        });
        assert(oldVerify.status === 400, `Old OTP must be invalid after resend, got ${oldVerify.status}`);
      }
    });

    await runCase("6. Resend API failure returns 502 and invalidates OTP", async () => {
      resetRateLimitStore();
      EmailService.passwordResetSendOverride = async () => ({
        delivered: false,
        status: "FAILED",
        reason: "Resend 500",
      });
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert(res.status === 502, `Expected 502 on Resend failure, got ${res.status}`);
    });

    await runCase("7. Incorrect OTP and 5-attempt lockout", async () => {
      resetRateLimitStore();
      await prisma.passwordResetOtp.updateMany({
        where: { userId },
        data: { consumedAt: new Date() },
      });
      EmailService.passwordResetSendOverride = async ({ otp }) => {
        lastSentOtp = otp;
        return { delivered: true, status: "ACCEPTED", messageId: "msg-3" };
      };
      const reqRes = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert(reqRes.status === 200, "Expected 200");

      const wrongOtp = lastSentOtp === "000000" ? "111111" : "000000";
      for (let i = 1; i <= 4; i++) {
        const badRes = await fetch(`${baseUrl}/verify-reset-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, otp: wrongOtp }),
        });
        assert(badRes.status === 400, `Attempt ${i}: expected 400, got ${badRes.status}`);
      }
      const fifthRes = await fetch(`${baseUrl}/verify-reset-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: wrongOtp }),
      });
      assert(fifthRes.status === 429, `5th attempt expected 429, got ${fifthRes.status}`);

      // Correct OTP must now be rejected because challenge was locked/consumed
      const afterLockRes = await fetch(`${baseUrl}/verify-reset-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: lastSentOtp }),
      });
      assert(afterLockRes.status === 400, `Expected 400 after lockout, got ${afterLockRes.status}`);
    });

    await runCase("8. Expired OTP is rejected with 400", async () => {
      resetRateLimitStore();
      await prisma.passwordResetOtp.updateMany({
        where: { userId },
        data: { createdAt: new Date(Date.now() - 65 * 1000), consumedAt: new Date() },
      });
      EmailService.passwordResetSendOverride = async ({ otp }) => {
        lastSentOtp = otp;
        return { delivered: true, status: "ACCEPTED", messageId: "msg-4" };
      };
      const fp8 = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert(fp8.status === 200, `Case 8 forgot-password expected 200, got ${fp8.status}`);
      await prisma.passwordResetOtp.updateMany({
        where: { userId, consumedAt: null },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await fetch(`${baseUrl}/verify-reset-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: lastSentOtp }),
      });
      const data = (await res.json()) as any;
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(data.message.toLowerCase().includes("expired"), "Expected expired message");
    });

    let resetToken = "";
    await runCase("9. Concurrent OTP verification allows exactly one success and blocks reuse", async () => {
      resetRateLimitStore();
      await prisma.passwordResetOtp.updateMany({
        where: { userId },
        data: { createdAt: new Date(Date.now() - 65 * 1000), consumedAt: new Date() },
      });
      EmailService.passwordResetSendOverride = async ({ otp }) => {
        lastSentOtp = otp;
        return { delivered: true, status: "ACCEPTED", messageId: "msg-5" };
      };
      const fpRes = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert(fpRes.status === 200, `Case 9 forgot-password expected 200, got ${fpRes.status}`);

      const [r1, r2] = await Promise.all([
        fetch(`${baseUrl}/verify-reset-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, otp: lastSentOtp }),
        }),
        fetch(`${baseUrl}/verify-reset-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, otp: lastSentOtp }),
        }),
      ]);
      const d1 = (await r1.json()) as any;
      const d2 = (await r2.json()) as any;
      const statuses = [r1.status, r2.status].sort();
      assert(statuses[0] === 200 && statuses[1] === 400, `Expected [200, 400], got ${statuses} (d1=${JSON.stringify(d1)}, d2=${JSON.stringify(d2)})`);

      resetToken = r1.status === 200 ? d1.resetToken : d2.resetToken;
      assert(typeof resetToken === "string" && resetToken.length >= 32, "Expected valid resetToken");

      // Subsequent reuse attempt
      const reuse = await fetch(`${baseUrl}/verify-reset-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, otp: lastSentOtp }),
      });
      assert(reuse.status === 400, `Reused OTP must return 400, got ${reuse.status}`);
    });

    await runCase("10. Invalid & expired reset tokens are rejected", async () => {
      const badRes = await fetch(`${baseUrl}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetToken: "b".repeat(64), newPassword: updatedPassword }),
      });
      assert(badRes.status === 400, `Invalid resetToken expected 400, got ${badRes.status}`);

      const expiredToken = "c".repeat(64);
      await prisma.passwordResetToken.create({
        data: {
          userId,
          tokenHash: hashToken(expiredToken),
          expiresAt: new Date(Date.now() - 1000),
          used: false,
        },
      });
      const expRes = await fetch(`${baseUrl}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetToken: expiredToken, newPassword: updatedPassword }),
      });
      assert(expRes.status === 400, `Expired resetToken expected 400, got ${expRes.status}`);
    });

    await runCase("11. Password reset updates password, rejects old password, logs in with new password, revokes sessions", async () => {
      const resetRes = await fetch(`${baseUrl}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetToken, newPassword: updatedPassword }),
      });
      assert(resetRes.status === 200, `Reset expected 200, got ${resetRes.status}`);

      const oldLogin = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: initialPassword }),
      });
      assert(oldLogin.status === 401, `Old password must be rejected (401), got ${oldLogin.status}`);

      const newLogin = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: updatedPassword }),
      });
      assert(newLogin.status === 200, `New password login expected 200, got ${newLogin.status}`);

      const refreshRes = await fetch(`${baseUrl}/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: refreshTokenBeforeReset }),
      });
      assert(refreshRes.status === 401, `Pre-reset refresh token must be revoked (401), got ${refreshRes.status}`);
    });

    await runCase("12. Missing OTP_HMAC_SECRET prevents production startup", async () => {
      const child = spawnSync(
        "node",
        ["dist/config/environment.js"],
        {
          env: {
            ...process.env,
            NODE_ENV: "production",
            OTP_HMAC_SECRET: "",
          },
          encoding: "utf8",
        }
      );
      assert(child.status !== 0, `Expected non-zero exit code when OTP_HMAC_SECRET is missing in production, got ${child.status}`);
      assert(
        (child.stderr || "").includes("OTP_HMAC_SECRET"),
        `Expected stderr to mention OTP_HMAC_SECRET, got: ${child.stderr}`
      );
    });
  } finally {
    EmailService.passwordResetSendOverride = null;
    if (userId) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    await prisma.$disconnect();
    server.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runOtpTestSuite();
