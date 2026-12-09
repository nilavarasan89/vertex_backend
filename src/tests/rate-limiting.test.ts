import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { resetRateLimitStore } from "../middlewares/rate-limiter";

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
  console.log("=========================================================");
  console.log("  Vertex Docs Mobile — Rate Limiting Comprehensive Tests");
  console.log("=========================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api/auth`;

  // Seed a valid test user for login verification
  const seedEmail = `rate-limit-seed-${Date.now()}@example.com`;
  const seedPassword = "ValidPassword123!";
  const seedFullName = "Rate Limit Tester";

  let seedAccessToken = "";

  try {
    // Register the seed user
    const regRes = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "203.0.113.1",
      },
      body: JSON.stringify({
        email: seedEmail,
        password: seedPassword,
        fullName: seedFullName,
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regData = (await regRes.json()) as any;
    assert(regRes.status === 201, `Failed to seed test user: ${regRes.status}`);
    seedAccessToken = regData.accessToken;

    // Reset rate limiter store after seeding
    resetRateLimitStore();

    // -------------------------------------------------------------
    // Scenario 1: Proxy IP detection (trust proxy = 1)
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const clientIp1 = "198.51.100.10";
      const clientIp2 = "198.51.100.20";

      // Request from IP 1
      const res1 = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": clientIp1,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: "user1@example.com", password: "wrong" }),
      });
      const remaining1 = Number(res1.headers.get("ratelimit-remaining"));

      // Request from IP 2
      const res2 = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": clientIp2,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: "user2@example.com", password: "wrong" }),
      });
      const remaining2 = Number(res2.headers.get("ratelimit-remaining"));

      // Different client IPs must not share the IP rate limit counter
      assert(remaining1 === remaining2, `Expected both IPs to independently have initial quota, got ${remaining1} and ${remaining2}`);

      results.push({ name: "1. Proxy IP detection and independent IP tracking", passed: true });
      console.log("  ✓ 1. Proxy IP detection correctly reads X-Forwarded-For via trust proxy");
    } catch (e: any) {
      results.push({ name: "1. Proxy IP detection and independent IP tracking", passed: false, error: e.message });
      console.error("  ✗ 1. Proxy IP detection failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 2: Repeated failed logins against one account are limited (Account Protection)
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const targetAccount = `target-account-${Date.now()}@example.com`;

      // Make 5 failed attempts from 5 DIFFERENT IPs (simulating distributed attack)
      for (let i = 1; i <= 5; i++) {
        const res = await fetch(`${baseUrl}/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": `198.51.100.${i}`,
            "x-test-rate-limit": "true",
          },
          body: JSON.stringify({ email: targetAccount, password: "BadPassword!" }),
        });
        assert(res.status === 401 || res.status === 404, `Expected 401/404, got ${res.status} on attempt ${i}`);
      }

      // 6th attempt from yet another new IP (198.51.100.99)
      const res6 = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.99",
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: targetAccount, password: "BadPassword!" }),
      });
      const data6 = (await res6.json()) as any;

      assert(res6.status === 429, `Expected 429 for account lockout, got ${res6.status}`);
      assert(data6.error === "RateLimitExceeded", `Expected error RateLimitExceeded, got ${data6.error}`);
      assert(data6.message.includes("account"), `Expected account-specific limit message, got: ${data6.message}`);
      assert(typeof data6.retryAfterSeconds === "number", "Expected retryAfterSeconds in response");

      results.push({ name: "2. Repeated attempts against one account are limited across distributed IPs", passed: true });
      console.log("  ✓ 2. Repeated attempts against one account are limited across distributed IPs (max 5)");
    } catch (e: any) {
      results.push({ name: "2. Repeated attempts against one account are limited across distributed IPs", passed: false, error: e.message });
      console.error("  ✗ 2. Account-based rate limiting failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 3: Changing email addresses does not bypass the IP limit
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const attackingIp = "203.0.113.88";

      // Send 20 login attempts from the same IP with distinct emails (1 attempt per email)
      for (let i = 1; i <= 20; i++) {
        const res = await fetch(`${baseUrl}/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": attackingIp,
            "x-test-rate-limit": "true",
          },
          body: JSON.stringify({ email: `rotating-victim-${i}@example.com`, password: "any-password" }),
        });
        assert(res.status === 401 || res.status === 404, `Expected 401/404, got ${res.status} on attempt ${i}`);
      }

      // 21st attempt with a brand new email address from the same IP
      const res21 = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": attackingIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: "fresh-new-email@example.com", password: "any-password" }),
      });
      const data21 = (await res21.json()) as any;

      assert(res21.status === 429, `Expected 429 for IP exhaustion, got ${res21.status}`);
      assert(data21.error === "RateLimitExceeded", `Expected error RateLimitExceeded, got ${data21.error}`);
      assert(data21.message.includes("network"), `Expected network/IP limit message, got: ${data21.message}`);

      results.push({ name: "3. Changing email addresses does not bypass the IP limit", passed: true });
      console.log("  ✓ 3. Changing email addresses does not bypass IP rate limit (max 20 per IP)");
    } catch (e: any) {
      results.push({ name: "3. Changing email addresses does not bypass the IP limit", passed: false, error: e.message });
      console.error("  ✗ 3. IP bypass test failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 4: Successful login works within permitted limits & resets failure counter
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const legitimateIp = "192.0.2.77";

      // 2 failed attempts
      for (let i = 1; i <= 2; i++) {
        const res = await fetch(`${baseUrl}/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": legitimateIp,
            "x-test-rate-limit": "true",
          },
          body: JSON.stringify({ email: seedEmail, password: "IncorrectPassword" }),
        });
        assert(res.status === 401, `Expected 401 for incorrect password, got ${res.status}`);
      }

      // 3rd attempt: Correct password
      const successRes = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": legitimateIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: seedEmail, password: seedPassword }),
      });
      const successData = (await successRes.json()) as any;

      assert(successRes.status === 200, `Expected 200 for valid login, got ${successRes.status}`);
      assert(typeof successData.accessToken === "string", "Expected access token on successful login");

      // Verify account counter was reset on success: user can fail again without immediate lockout
      const postSuccessRes = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "192.0.2.88",
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: seedEmail, password: "WrongAgain" }),
      });
      assert(postSuccessRes.status === 401, "Account counter was reset on previous success; should get 401 not 429");

      results.push({ name: "4. Successful login works within permitted limits and resets account counter", passed: true });
      console.log("  ✓ 4. Successful login works within permitted limits and resets account failure counter");
    } catch (e: any) {
      results.push({ name: "4. Successful login works within permitted limits and resets account counter", passed: false, error: e.message });
      console.error("  ✗ 4. Successful login test failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 5: /api/auth/me does not consume the login quota
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const userIp = "192.0.2.105";

      // Send 25 requests to GET /me (simulating routine app polling/navigation)
      for (let i = 1; i <= 25; i++) {
        const res = await fetch(`${baseUrl}/me`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${seedAccessToken}`,
            "X-Forwarded-For": userIp,
            "x-test-rate-limit": "true",
          },
        });
        assert(res.status === 200, `Expected 200 for /me, got ${res.status}`);
      }

      // Now attempt POST /login from the same IP
      const loginRes = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": userIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: seedEmail, password: seedPassword }),
      });
      assert(loginRes.status === 200, `Expected 200 for login after /me calls, got ${loginRes.status}`);

      results.push({ name: "5. /api/auth/me does not consume the login quota", passed: true });
      console.log("  ✓ 5. GET /api/auth/me requests do not consume the login-attempt quota");
    } catch (e: any) {
      results.push({ name: "5. /api/auth/me does not consume the login quota", passed: false, error: e.message });
      console.error("  ✗ 5. /me quota isolation test failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 6: /api/auth/refresh does not consume the login quota
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const userIp = "192.0.2.110";

      // Send 25 requests to POST /refresh with invalid token
      for (let i = 1; i <= 25; i++) {
        const res = await fetch(`${baseUrl}/refresh`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": userIp,
            "x-test-rate-limit": "true",
          },
          body: JSON.stringify({ refreshToken: "invalid-dummy-token" }),
        });
        assert(res.status === 401, `Expected 401 for bad refresh token, got ${res.status}`);
      }

      // Now attempt POST /login from that same IP
      const loginRes = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": userIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: seedEmail, password: seedPassword }),
      });
      assert(loginRes.status === 200, `Expected 200 for login after /refresh calls, got ${loginRes.status}`);

      results.push({ name: "6. /api/auth/refresh does not consume the login quota", passed: true });
      console.log("  ✓ 6. POST /api/auth/refresh requests do not consume the login-attempt quota");
    } catch (e: any) {
      results.push({ name: "6. /api/auth/refresh does not consume the login quota", passed: false, error: e.message });
      console.error("  ✗ 6. /refresh quota isolation test failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 7: Registration endpoint has independent rate limiting
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const regIp = "192.0.2.150";

      // Send 10 registration requests
      for (let i = 1; i <= 10; i++) {
        const res = await fetch(`${baseUrl}/register`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": regIp,
            "x-test-rate-limit": "true",
          },
          body: JSON.stringify({
            email: `reg-test-${Date.now()}-${i}@example.com`,
            password: "SecurePassword123!",
            fullName: `User ${i}`,
            termsAccepted: true,
            privacyNoticeAcknowledged: true,
          }),
        });
        assert(res.status === 201, `Expected 201 on registration ${i}, got ${res.status}`);
      }

      // 11th registration attempt from same IP must be rate-limited
      const reg11 = await fetch(`${baseUrl}/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": regIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({
          email: `reg-test-${Date.now()}-11@example.com`,
          password: "SecurePassword123!",
          fullName: "User 11",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      assert(reg11.status === 429, `Expected 429 for registration limit, got ${reg11.status}`);

      // But login from this IP should still have its full quota available!
      const loginCheck = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": regIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: seedEmail, password: seedPassword }),
      });
      assert(loginCheck.status === 200, `Expected 200 for login despite registration limit, got ${loginCheck.status}`);

      results.push({ name: "7. Registration endpoint has independent rate limiting", passed: true });
      console.log("  ✓ 7. Registration endpoint has independent rate limiting (max 10) without affecting login");
    } catch (e: any) {
      results.push({ name: "7. Registration endpoint has independent rate limiting", passed: false, error: e.message });
      console.error("  ✗ 7. Registration rate limiting failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 8: Password reset endpoints have independent rate limiting
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const pwIp = "192.0.2.160";
      const pwEmail = `pw-reset-${Date.now()}@example.com`;

      // 5 forgot-password requests
      for (let i = 1; i <= 5; i++) {
        const res = await fetch(`${baseUrl}/forgot-password`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": pwIp,
            "x-test-rate-limit": "true",
          },
          body: JSON.stringify({ email: pwEmail }),
        });
        assert(res.status === 200, `Expected 200 for forgot-password, got ${res.status}`);
      }

      // 6th forgot-password request
      const res6 = await fetch(`${baseUrl}/forgot-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": pwIp,
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: pwEmail }),
      });
      assert(res6.status === 429, `Expected 429 for forgot-password limit, got ${res6.status}`);

      results.push({ name: "8. Password reset endpoint has targeted rate limiting", passed: true });
      console.log("  ✓ 8. Password reset endpoint has targeted rate limiting (max 5)");
    } catch (e: any) {
      results.push({ name: "8. Password reset endpoint has targeted rate limiting", passed: false, error: e.message });
      console.error("  ✗ 8. Password reset rate limiting failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 9: Rate limiting does not reveal whether an account exists
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const existingEmail = seedEmail;
      const nonexistentEmail = `definitely-not-found-${Date.now()}@example.com`;

      // Trip the account limit for existing email
      for (let i = 1; i <= 5; i++) {
        await fetch(`${baseUrl}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-test-rate-limit": "true", "X-Forwarded-For": `198.51.200.${i}` },
          body: JSON.stringify({ email: existingEmail, password: "wrong" }),
        });
      }
      const existingLimitRes = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-rate-limit": "true", "X-Forwarded-For": "198.51.200.99" },
        body: JSON.stringify({ email: existingEmail, password: "wrong" }),
      });
      const existingData = (await existingLimitRes.json()) as any;

      // Trip the account limit for nonexistent email
      for (let i = 1; i <= 5; i++) {
        await fetch(`${baseUrl}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-test-rate-limit": "true", "X-Forwarded-For": `198.51.201.${i}` },
          body: JSON.stringify({ email: nonexistentEmail, password: "wrong" }),
        });
      }
      const nonexistentLimitRes = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-rate-limit": "true", "X-Forwarded-For": "198.51.201.99" },
        body: JSON.stringify({ email: nonexistentEmail, password: "wrong" }),
      });
      const nonexistentData = (await nonexistentLimitRes.json()) as any;

      assert(existingLimitRes.status === 429, "Existing account must return 429 when limited");
      assert(nonexistentLimitRes.status === 429, "Nonexistent account must return 429 when limited");
      assert(existingData.error === nonexistentData.error, "Error code must be identical");
      assert(existingData.message === nonexistentData.message, "Error message must be identical to prevent enumeration");

      results.push({ name: "9. Rate limiting does not reveal whether an account exists", passed: true });
      console.log("  ✓ 9. Rate limiting responses are identical for existing and nonexistent accounts");
    } catch (e: any) {
      results.push({ name: "9. Rate limiting does not reveal whether an account exists", passed: false, error: e.message });
      console.error("  ✗ 9. Account enumeration test failed:", e.message);
    }

    // -------------------------------------------------------------
    // Scenario 10: Email normalization prevents case-variation bypass
    // -------------------------------------------------------------
    try {
      resetRateLimitStore();
      const baseEmail = `normalize-test-${Date.now()}@example.com`;

      // 5 attempts with various casing and surrounding whitespace
      const variations = [
        baseEmail.toLowerCase(),
        baseEmail.toUpperCase(),
        `  ${baseEmail}  `,
        baseEmail.replace("normalize", "Normalize"),
        baseEmail.replace("test", "TEST"),
      ];

      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${baseUrl}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-test-rate-limit": "true", "X-Forwarded-For": `198.51.202.${i}` },
          body: JSON.stringify({ email: variations[i], password: "wrong" }),
        });
        assert(res.status === 401 || res.status === 404, `Expected 401/404 on attempt ${i + 1}`);
      }

      // 6th attempt with standard email casing must be rate-limited
      const res6 = await fetch(`${baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-rate-limit": "true", "X-Forwarded-For": "198.51.202.99" },
        body: JSON.stringify({ email: baseEmail, password: "wrong" }),
      });
      assert(res6.status === 429, `Expected 429 for normalized account lockout, got ${res6.status}`);

      results.push({ name: "10. Email normalization prevents case-variation bypass", passed: true });
      console.log("  ✓ 10. Email normalization prevents case and whitespace bypass variations");
    } catch (e: any) {
      results.push({ name: "10. Email normalization prevents case-variation bypass", passed: false, error: e.message });
      console.error("  ✗ 10. Email normalization test failed:", e.message);
    }
  } finally {
    // Cleanup seed user and close server
    try {
      await prisma.user.deleteMany({
        where: { email: { startsWith: "rate-limit-" } },
      });
    } catch (_) {}

    server.close();
  }

  console.log("\n==================== Test Summary ====================");
  const passedCount = results.filter((r) => r.passed).length;
  console.log(`  Passed: ${passedCount}/${results.length}`);
  console.log("======================================================");

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error("Fatal test runner error:", err);
  process.exit(1);
});
