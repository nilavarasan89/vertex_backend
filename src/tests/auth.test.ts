import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { hashToken } from "../utils/token";
import { EmailService } from "../services/email.service";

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

async function runTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs Mobile — 14 Authentication Scenarios");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api/auth`;

  const testEmail = `test-auth-${Date.now()}@example.com`;
  const initialPassword = "InitialSecurePassword123!";
  const newPassword = "UpdatedSecurePassword456!";
  const testFullName = "Test Engineer";

  let savedRefreshTokenBeforeReset = "";
  let validResetCode = "";

  try {
    // -------------------------------------------------------------
    // Scenario 1: Successful Registration
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: initialPassword,
          fullName: testFullName,
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 201, `Expected status 201, got ${res.status}`);
      assert(data.user?.email === testEmail.toLowerCase(), "Email does not match normalized email");
      assert(data.user?.fullName === testFullName, "Full name does not match");
      assert(data.user?.role === "USER", "Default role should be USER");
      assert(data.user?.passwordHash === undefined, "Password hash must NEVER be exposed");
      assert(typeof data.accessToken === "string", "Registration should establish accessToken");
      assert(typeof data.refreshToken === "string", "Registration should establish refreshToken");

      results.push({ name: "1. Successful registration", passed: true });
    } catch (err: any) {
      results.push({ name: "1. Successful registration", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 2: Duplicate Email Registration (HTTP 409)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail.toUpperCase(),
          password: "AnotherPassword456!",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 409, `Expected status 409, got ${res.status}`);
      assert(data.error === "Conflict", `Expected error "Conflict", got "${data.error}"`);

      results.push({ name: "2. Duplicate email registration", passed: true });
    } catch (err: any) {
      results.push({ name: "2. Duplicate email registration", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 3: Successful Login
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: initialPassword,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected status 200, got ${res.status}`);
      assert(typeof data.accessToken === "string" && data.accessToken.length > 20, "Missing access token");
      assert(typeof data.refreshToken === "string" && data.refreshToken.length > 20, "Missing refresh token");
      assert(data.user?.email === testEmail.toLowerCase(), "Login user email mismatch");

      savedRefreshTokenBeforeReset = data.refreshToken;

      results.push({ name: "3. Successful login", passed: true });
    } catch (err: any) {
      results.push({ name: "3. Successful login", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 4: Incorrect Password (HTTP 401 with appropriate error)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: "CompletelyWrongPassword!",
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 401, `Expected status 401, got ${res.status}`);
      assert(data.error === "Unauthorized", `Expected error "Unauthorized", got "${data.error}"`);
      assert(
        data.message.toLowerCase().includes("invalid email or password"),
        `Expected invalid credentials message, got "${data.message}"`
      );

      results.push({ name: "4. Incorrect password", passed: true });
    } catch (err: any) {
      results.push({ name: "4. Incorrect password", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 5: Unknown Email (Helpful message explaining user must register)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "unknown-unregistered-user-999@example.com",
          password: "SomePassword123!",
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 401, `Expected status 401 for unknown email (enumeration protection), got ${res.status}`);
      assert(
        data.message.toLowerCase().includes("invalid email or password"),
        `Expected generic invalid credentials message, got "${data.message}"`
      );

      results.push({ name: "5. Unknown email", passed: true });
    } catch (err: any) {
      results.push({ name: "5. Unknown email", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 6: Invalid Email Format (HTTP 400)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "not-an-email-address",
          password: "SomePassword123!",
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 400, `Expected status 400, got ${res.status}`);
      assert(data.error === "BadRequest", `Expected error "BadRequest", got "${data.error}"`);

      results.push({ name: "6. Invalid email format", passed: true });
    } catch (err: any) {
      results.push({ name: "6. Invalid email format", passed: false, error: err.message });
    }

    let capturedOtp = "";
    let verifiedResetToken = "";
    EmailService.passwordResetSendOverride = async ({ otp }) => {
      capturedOtp = otp;
      return { delivered: true, status: "ACCEPTED", messageId: "test-auth-msg" };
    };

    // -------------------------------------------------------------
    // Scenario 7: Forgot Password for an Existing Email (Email OTP)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: testEmail }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected status 200, got ${res.status}`);
      assert(typeof data.message === "string", "Expected confirmation message");
      assert(data.devCode === undefined, "OTP must never be returned in API response");
      assert(/^\d{6}$/.test(capturedOtp), "Expected 6-digit OTP to be sent to EmailService");

      // Verify OTP to obtain short-lived resetToken
      const verifyRes = await fetch(`${baseUrl}/verify-reset-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: testEmail, otp: capturedOtp }),
      });
      const verifyData = (await verifyRes.json()) as any;
      assert(verifyRes.status === 200, `Expected verify status 200, got ${verifyRes.status}`);
      assert(typeof verifyData.resetToken === "string" && verifyData.resetToken.length >= 32, "Expected resetToken");
      verifiedResetToken = verifyData.resetToken;

      results.push({ name: "7. Forgot password & verify OTP for an existing email", passed: true });
    } catch (err: any) {
      results.push({ name: "7. Forgot password & verify OTP for an existing email", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 8: Forgot Password for an Unknown Email (Never reveals account presence)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "unknown-security-check@example.com" }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected status 200, got ${res.status}`);
      assert(
        data.message.toLowerCase().includes("if an account"),
        "Must use neutral messaging to protect account enumeration"
      );

      results.push({ name: "8. Forgot password for an unknown email", passed: true });
    } catch (err: any) {
      results.push({ name: "8. Forgot password for an unknown email", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 9: Successful Password Reset
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resetToken: verifiedResetToken,
          newPassword: newPassword,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected status 200, got ${res.status}`);
      assert(data.message.toLowerCase().includes("successfully"), "Expected success confirmation");

      results.push({ name: "9. Successful password reset", passed: true });
    } catch (err: any) {
      results.push({ name: "9. Successful password reset", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 10: Expired Reset Token Rejection (HTTP 400)
    // -------------------------------------------------------------
    try {
      const user = await prisma.user.findUnique({ where: { email: testEmail.toLowerCase() } });
      const expiredRawToken = "a".repeat(64);
      await prisma.passwordResetToken.create({
        data: {
          tokenHash: hashToken(expiredRawToken),
          userId: user!.id,
          expiresAt: new Date(Date.now() - 60 * 1000),
          used: false,
        },
      });

      const res = await fetch(`${baseUrl}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resetToken: expiredRawToken,
          newPassword: "AnotherNewPassword789!",
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 400, `Expected status 400 for expired token, got ${res.status}`);
      assert(data.message.toLowerCase().includes("expired"), `Expected message to mention expired, got "${data.message}"`);

      results.push({ name: "10. Expired reset token", passed: true });
    } catch (err: any) {
      results.push({ name: "10. Expired reset token", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 11: Reused Reset Token Rejection (HTTP 400)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resetToken: verifiedResetToken,
          newPassword: "YetAnotherPassword111!",
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 400, `Expected status 400 for reused token, got ${res.status}`);
      assert(data.message.toLowerCase().includes("already been used"), `Expected used message, got "${data.message}"`);

      results.push({ name: "11. Reused reset token", passed: true });
    } catch (err: any) {
      results.push({ name: "11. Reused reset token", passed: false, error: err.message });
    }

    EmailService.passwordResetSendOverride = null;

    // -------------------------------------------------------------
    // Scenario 12: Login with the New Password
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: newPassword,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected status 200 with new password, got ${res.status}`);
      assert(typeof data.accessToken === "string", "Expected access token");

      results.push({ name: "12. Login with the new password", passed: true });
    } catch (err: any) {
      results.push({ name: "12. Login with the new password", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 13: Login with the Old Password Rejection (HTTP 401)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testEmail,
          password: initialPassword,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 401, `Expected status 401 with old password, got ${res.status}`);
      assert(
        data.message.toLowerCase().includes("invalid email or password"),
        `Expected invalid credentials message, got "${data.message}"`
      );

      results.push({ name: "13. Login with the old password", passed: true });
    } catch (err: any) {
      results.push({ name: "13. Login with the old password", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 14: Refresh Token Revocation After Password Reset
    // -------------------------------------------------------------
    try {
      // Attempt to refresh with savedRefreshTokenBeforeReset (issued before reset)
      const res = await fetch(`${baseUrl}/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refreshToken: savedRefreshTokenBeforeReset,
        }),
      });
      const data = (await res.json()) as any;

      assert(res.status === 401, `Expected status 401 for revoked refresh token, got ${res.status}`);
      assert(data.message.toLowerCase().includes("revoked"), `Expected message to mention revoked, got "${data.message}"`);

      results.push({ name: "14. Refresh token revocation after password reset", passed: true });
    } catch (err: any) {
      results.push({ name: "14. Refresh token revocation after password reset", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Scenario 15: Case-Insensitive / Padded Email Login Normalization
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `  ${testEmail.toUpperCase()}  `,
          password: newPassword,
        }),
      });
      const data = (await res.json()) as any;
      assert(res.status === 200, `Expected 200 for case-insensitive login, got ${res.status}`);
      assert(data.user?.email === testEmail.toLowerCase(), "Returned email should match normalized lowercase");

      results.push({ name: "15. Case-insensitive email login", passed: true });
    } catch (err: any) {
      results.push({ name: "15. Case-insensitive email login", passed: false, error: err.message });
    }

  } finally {
    // Clean up test user records
    try {
      await prisma.user.deleteMany({
        where: { email: testEmail.toLowerCase() },
      });
      console.log(`[Cleanup] Removed test records for ${testEmail}`);
    } catch (cleanupErr: any) {
      console.error("[Cleanup Error]", cleanupErr.message);
    }

    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }

  // Print Summary
  console.log("\n==================== Test Results ====================");
  let allPassed = true;
  for (const r of results) {
    if (r.passed) {
      console.log(`  ✓ ${r.name}`);
    } else {
      console.error(`  ✗ ${r.name}: ${r.error}`);
      allPassed = false;
    }
  }
  console.log("======================================================\n");

  if (!allPassed) {
    process.exit(1);
  } else {
    console.log("All 14 authentication scenarios PASSED successfully! 🚀");
  }
}

runTestSuite();
