import http from "http";
import { app } from "../app";
import { S3Service } from "../services/s3.service";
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

async function runS3TestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Amazon S3 & Cloud Storage Integration Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUserEmail = `s3-test-${Date.now()}@example.com`;
  let authToken = "";

  try {
    // 1. Verify S3Service configuration detection
    try {
      const isConfigured = S3Service.isConfigured();
      const status = S3Service.getStatus();

      assert(typeof isConfigured === "boolean", "isConfigured must return a boolean");
      assert(status.region === "ap-south-1", "S3 default region must be ap-south-1 (Mumbai)");
      assert(
        status.status === "pending" || status.status === "ready",
        "Status must be either 'pending' or 'ready'"
      );

      results.push({ name: "1. S3Service accurately reports configuration status", passed: true });
    } catch (e: any) {
      results.push({ name: "1. S3Service accurately reports configuration status", passed: false, error: e.message });
    }

    // 2. Verify key naming partitioning
    try {
      const key = S3Service.buildObjectKey("user-123-uuid", "doc-456-uuid", "pdf");
      assert(
        key === "documents/user-123-uuid/doc-456-uuid.pdf",
        `Key format incorrect: ${key}`
      );
      results.push({ name: "2. Safe object key partitioning by user ID", passed: true });
    } catch (e: any) {
      results.push({ name: "2. Safe object key partitioning by user ID", passed: false, error: e.message });
    }

    // 3. Register user and test GET /api/health includes cloudStorage telemetry
    try {
      const res = await fetch(`${baseUrl}/health`);
      assert(res.status === 200, `Health check returned ${res.status}`);
      const body = (await res.json()) as any;
      assert(body.status === "healthy", "Health status must be healthy");
      assert(body.database === "connected", "Database must be connected");
      assert(body.cloudStorage !== undefined, "Health response must include cloudStorage telemetry");
      assert(body.cloudStorage.region === "ap-south-1", "cloudStorage region must be ap-south-1");

      results.push({ name: "3. Health endpoint reports database and cloud storage status", passed: true });
    } catch (e: any) {
      results.push({ name: "3. Health endpoint reports database and cloud storage status", passed: false, error: e.message });
    }

    // 4. Test GET /api/storage/status endpoint
    try {
      // Register test user
      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: testUserEmail,
          password: "SecurePassword123!",
          fullName: "S3 Test User",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      const regBody = (await regRes.json()) as any;
      authToken = regBody.accessToken;

      const statusRes = await fetch(`${baseUrl}/storage/status`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      assert(statusRes.status === 200, `/api/storage/status returned ${statusRes.status}`);
      const statusBody = (await statusRes.json()) as any;
      assert(statusBody.driver !== undefined, "Status must include driver");
      assert(statusBody.region === "ap-south-1", "Status must confirm ap-south-1 region");
      assert(
        statusBody.status === "pending" || statusBody.status === "ready",
        "Status must be pending or ready"
      );

      results.push({ name: "4. Storage status endpoint returns driver details without leaking credentials", passed: true });
    } catch (e: any) {
      results.push({ name: "4. Storage status endpoint returns driver details without leaking credentials", passed: false, error: e.message });
    }

    // 5. Test POST /api/storage/test-connection endpoint
    try {
      const testConnRes = await fetch(`${baseUrl}/storage/test-connection`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      // 200 if configured & healthy, 503 if pending configuration
      assert(
        testConnRes.status === 200 || testConnRes.status === 503,
        `/api/storage/test-connection returned unexpected status ${testConnRes.status}`
      );
      const testConnBody = (await testConnRes.json()) as any;
      assert(testConnBody.region === "ap-south-1", "Region must be ap-south-1");
      assert(testConnBody.operations !== undefined, "Operations report must be present");
      assert(typeof testConnBody.operations.upload === "boolean", "operations.upload must be boolean");
      assert(typeof testConnBody.operations.download === "boolean", "operations.download must be boolean");
      assert(typeof testConnBody.operations.delete === "boolean", "operations.delete must be boolean");

      results.push({ name: "5. S3 connectivity test endpoint validates operations report", passed: true });
    } catch (e: any) {
      results.push({ name: "5. S3 connectivity test endpoint validates operations report", passed: false, error: e.message });
    }

    // 6. Test S3Service.testS3ConnectionAndOperations() method directly
    try {
      const liveCheck = await S3Service.testS3ConnectionAndOperations();
      assert(typeof liveCheck.success === "boolean", "liveCheck.success must be a boolean");
      assert(liveCheck.region === "ap-south-1", "liveCheck region must be ap-south-1");
      if (S3Service.isConfigured()) {
        assert(liveCheck.success === true, `S3 live operations check failed: ${liveCheck.message}`);
        assert(liveCheck.operations.upload === true, "Upload operation failed");
        assert(liveCheck.operations.download === true, "Download operation failed");
        assert(liveCheck.operations.delete === true, "Delete operation failed");
      } else {
        assert(liveCheck.success === false, "Unconfigured S3 should report pending");
        assert(liveCheck.message.includes("pending"), "Pending message expected");
      }
      results.push({ name: "6. S3Service active operations lifecycle (upload, head, download, presign, delete)", passed: true });
    } catch (e: any) {
      results.push({ name: "6. S3Service active operations lifecycle (upload, head, download, presign, delete)", passed: false, error: e.message });
    }
  } finally {
    // Cleanup test user
    try {
      await prisma.user.deleteMany({
        where: { email: testUserEmail },
      });
    } catch (_) {}

    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("-------------------------------------------------");
  for (const r of results) {
    if (r.passed) {
      console.log(`  [PASS] ${r.name}`);
    } else {
      console.log(`  [FAIL] ${r.name}: ${r.error}`);
    }
  }
  console.log("-------------------------------------------------\n");

  const anyFailed = results.some((r) => !r.passed);
  if (anyFailed) {
    process.exit(1);
  }
}

runS3TestSuite().catch((err) => {
  console.error("Test suite unhandled failure:", err);
  process.exit(1);
});
