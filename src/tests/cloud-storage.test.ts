import http from "http";
import fs from "fs";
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

function toBlob(buffer: Buffer | string, type = "application/pdf"): Blob {
  return new Blob([buffer as any], { type });
}

async function runCloudStorageTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Subscription & Cloud Storage Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const freeUserEmail = `free-user-${Date.now()}@example.com`;
  const subUserAEmail = `sub-user-a-${Date.now()}@example.com`;
  const subUserBEmail = `sub-user-b-${Date.now()}@example.com`;
  const expiredUserEmail = `expired-user-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";

  let tokenFreeUser = "";
  let tokenSubUserA = "";
  let tokenSubUserB = "";
  let tokenExpiredUser = "";
  let uploadedDocIdUserA = "";
  let uploadedFileSize = 0;
  let expectedSha256 = "";

  try {
    // -------------------------------------------------------------
    // Setup: Register users
    // -------------------------------------------------------------
    // 1. FREE User
    const regFree = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: freeUserEmail,
        password: testPassword,
        fullName: "Free Tier User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const dataFree = (await regFree.json()) as any;
    tokenFreeUser = dataFree.accessToken;
    assert(!!tokenFreeUser, "Free user access token received");
    assert(dataFree.user.storagePlan === "FREE", "Free user has FREE plan");
    assert(dataFree.user.hasCloudAccess === false, "Free user has no cloud access");

    // 2. Subscribed User A (500 MiB quota configured)
    const regSubA = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: subUserAEmail,
        password: testPassword,
        fullName: "Subscribed User Alpha",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const dataSubA = (await regSubA.json()) as any;
    tokenSubUserA = dataSubA.accessToken;

    // Elevate User A to SUBSCRIPTION with custom 500 MiB quota
    await prisma.user.update({
      where: { email: subUserAEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
        storageQuotaBytes: BigInt(524288000), // 500 MiB dynamic quota
      },
    });

    // 3. Subscribed User B (100 MiB quota)
    const regSubB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: subUserBEmail,
        password: testPassword,
        fullName: "Subscribed User Beta",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const dataSubB = (await regSubB.json()) as any;
    tokenSubUserB = dataSubB.accessToken;

    await prisma.user.update({
      where: { email: subUserBEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
        storageQuotaBytes: BigInt(104857600), // 100 MiB
      },
    });

    // 4. Expired Subscription User
    const regExp = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: expiredUserEmail,
        password: testPassword,
        fullName: "Expired User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const dataExp = (await regExp.json()) as any;
    tokenExpiredUser = dataExp.accessToken;

    await prisma.user.update({
      where: { email: expiredUserEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "EXPIRED",
        subscriptionExpiresAt: new Date(Date.now() - 86400000), // Expired yesterday
      },
    });

    // -------------------------------------------------------------
    // Scenario 1: FREE user cloud access rejection (HTTP 403)
    // -------------------------------------------------------------
    try {
      // Test GET /storage/usage rejection for FREE user
      const usageRes = await fetch(`${baseUrl}/storage/usage`, {
        headers: { Authorization: `Bearer ${tokenFreeUser}` },
      });
      const usageErr = (await usageRes.json()) as any;
      assert(usageRes.status === 403, `Expected 403 for free user usage, got ${usageRes.status}`);
      assert(usageErr.code === "SUBSCRIPTION_REQUIRED", `Expected SUBSCRIPTION_REQUIRED, got ${usageErr.code}`);

      // Test POST /documents/upload rejection for FREE user
      const formData = new FormData();
      formData.append("file", toBlob("%PDF-1.4 sample file content", "application/pdf"), "test.pdf");
      const uploadRes = await fetch(`${baseUrl}/documents/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenFreeUser}` },
        body: formData,
      });
      const uploadErr = (await uploadRes.json()) as any;
      assert(uploadRes.status === 403, `Expected 403 for free user upload, got ${uploadRes.status}`);
      assert(uploadErr.code === "SUBSCRIPTION_REQUIRED", `Expected SUBSCRIPTION_REQUIRED, got ${uploadErr.code}`);
      assert(
        uploadErr.message.includes("Cloud Vault is available with a subscription"),
        `Expected subscription required message, got "${uploadErr.message}"`
      );

      // Test GET /documents listing rejection for FREE user
      const listRes = await fetch(`${baseUrl}/documents`, {
        headers: { Authorization: `Bearer ${tokenFreeUser}` },
      });
      assert(listRes.status === 403, `Expected 403 for free user document list, got ${listRes.status}`);

      results.push({ name: "1. FREE user cloud access rejected with HTTP 403", passed: true });
      console.log("PASS: 1. FREE user cloud access rejected with HTTP 403");
    } catch (err: any) {
      results.push({ name: "1. FREE user cloud access rejected with HTTP 403", passed: false, error: err.message });
      console.error("FAIL: 1. FREE user cloud access rejected with HTTP 403 -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 2: SUBSCRIPTION User Quota & Upload Verification
    // -------------------------------------------------------------
    try {
      // User A usage (dynamic 500 MiB quota)
      const res = await fetch(`${baseUrl}/storage/usage`, {
        headers: { Authorization: `Bearer ${tokenSubUserA}` },
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.hasCloudAccess === true, `Expected hasCloudAccess = true, got ${data.hasCloudAccess}`);
      assert(data.quotaBytes === 524288000, `Expected 524288000 bytes (500 MiB), got ${data.quotaBytes}`);
      assert(data.usedBytes === 0, `Expected 0 used bytes initially, got ${data.usedBytes}`);
      assert(data.plan === "SUBSCRIPTION", `Expected SUBSCRIPTION plan, got ${data.plan}`);
      assert(data.subscriptionStatus === "ACTIVE", `Expected ACTIVE status, got ${data.subscriptionStatus}`);

      // Perform upload
      const samplePdf = Buffer.from(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000058 00000 n\n0000000115 00000 n\ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n165\n%%EOF"
      );
      uploadedFileSize = samplePdf.length;
      expectedSha256 = crypto.createHash("sha256").update(samplePdf).digest("hex");

      const uploadForm = new FormData();
      uploadForm.append("file", toBlob(samplePdf, "application/pdf"), "Subscription_Guide.pdf");
      uploadForm.append("title", "Subscription Storage Guide");
      uploadForm.append("description", "Premium cloud vault architecture guide");

      const upRes = await fetch(`${baseUrl}/documents/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenSubUserA}` },
        body: uploadForm,
      });

      const upData = (await upRes.json()) as any;
      assert(upRes.status === 201, `Expected 201, got ${upRes.status}`);
      assert(upData.document.title === "Subscription Storage Guide", "Title matches");
      assert(upData.document.checksumSha256 === expectedSha256, "SHA-256 matches");
      uploadedDocIdUserA = upData.document.id;

      results.push({ name: "2. SUBSCRIPTION user upload and dynamic quota verified", passed: true });
      console.log("PASS: 2. SUBSCRIPTION user upload and dynamic quota verified");
    } catch (err: any) {
      results.push({ name: "2. SUBSCRIPTION user upload and dynamic quota verified", passed: false, error: err.message });
      console.error("FAIL: 2. SUBSCRIPTION user upload and dynamic quota verified -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 3: Quota consumption reflection
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/storage/usage`, {
        headers: { Authorization: `Bearer ${tokenSubUserA}` },
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.usedBytes === uploadedFileSize, `Expected used ${uploadedFileSize}, got ${data.usedBytes}`);
      assert(data.remainingBytes === 524288000 - uploadedFileSize, "Remaining bytes accurately calculated");
      assert(data.documentCount === 1, `Expected 1 document, got ${data.documentCount}`);

      results.push({ name: "3. Live quota consumption reflection", passed: true });
      console.log("PASS: 3. Live quota consumption reflection");
    } catch (err: any) {
      results.push({ name: "3. Live quota consumption reflection", passed: false, error: err.message });
      console.error("FAIL: 3. Live quota consumption reflection -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 4: Secure Download and SHA-256 match
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/documents/${uploadedDocIdUserA}/download`, {
        headers: { Authorization: `Bearer ${tokenSubUserA}` },
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const arrayBuf = await res.arrayBuffer();
      const downloadedBuffer = Buffer.from(arrayBuf);
      assert(downloadedBuffer.length === uploadedFileSize, "Downloaded byte size matches uploaded byte size");

      const downloadedHash = crypto.createHash("sha256").update(downloadedBuffer).digest("hex");
      assert(downloadedHash === expectedSha256, `SHA-256 checksum mismatch: ${downloadedHash} !== ${expectedSha256}`);

      results.push({ name: "4. Secure download with checksum verification", passed: true });
      console.log("PASS: 4. Secure download with checksum verification");
    } catch (err: any) {
      results.push({ name: "4. Secure download with checksum verification", passed: false, error: err.message });
      console.error("FAIL: 4. Secure download with checksum verification -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 5: Cross-User Multi-Tenancy Isolation
    // -------------------------------------------------------------
    try {
      const crossRes = await fetch(`${baseUrl}/documents/${uploadedDocIdUserA}/download`, {
        headers: { Authorization: `Bearer ${tokenSubUserB}` },
      });
      assert(crossRes.status === 404, `Expected 404 for cross-user download, got ${crossRes.status}`);

      const crossListRes = await fetch(`${baseUrl}/documents`, {
        headers: { Authorization: `Bearer ${tokenSubUserB}` },
      });
      const crossListData = (await crossListRes.json()) as any;
      assert(crossListRes.status === 200, `Expected 200, got ${crossListRes.status}`);
      assert(crossListData.documents.length === 0, "User B library does not contain User A files");

      results.push({ name: "5. Cross-user multi-tenancy isolation", passed: true });
      console.log("PASS: 5. Cross-user multi-tenancy isolation");
    } catch (err: any) {
      results.push({ name: "5. Cross-user multi-tenancy isolation", passed: false, error: err.message });
      console.error("FAIL: 5. Cross-user multi-tenancy isolation -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 6: Expired Subscription Enforcement
    // -------------------------------------------------------------
    try {
      const expForm = new FormData();
      expForm.append("file", toBlob("%PDF-1.4 expired test", "application/pdf"), "expired.pdf");
      const expUploadRes = await fetch(`${baseUrl}/documents/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenExpiredUser}` },
        body: expForm,
      });

      const expErr = (await expUploadRes.json()) as any;
      assert(expUploadRes.status === 403, `Expected 403 for expired upload, got ${expUploadRes.status}`);
      assert(expErr.code === "SUBSCRIPTION_EXPIRED", `Expected SUBSCRIPTION_EXPIRED, got ${expErr.code}`);
      assert(
        expErr.message.includes("Your subscription has expired"),
        `Expected expired message, got "${expErr.message}"`
      );

      results.push({ name: "6. Expired subscription blocks new cloud uploads", passed: true });
      console.log("PASS: 6. Expired subscription blocks new cloud uploads");
    } catch (err: any) {
      results.push({ name: "6. Expired subscription blocks new cloud uploads", passed: false, error: err.message });
      console.error("FAIL: 6. Expired subscription blocks new cloud uploads -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 7: Document Deletion and Atomic Quota Restoration
    // -------------------------------------------------------------
    try {
      const delRes = await fetch(`${baseUrl}/documents/${uploadedDocIdUserA}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenSubUserA}` },
      });
      assert(delRes.status === 200, `Expected 200, got ${delRes.status}`);

      const usageAfterDel = await fetch(`${baseUrl}/storage/usage`, {
        headers: { Authorization: `Bearer ${tokenSubUserA}` },
      });
      const usageData = (await usageAfterDel.json()) as any;
      assert(usageData.usedBytes === 0, `Expected 0 used bytes after deletion, got ${usageData.usedBytes}`);
      assert(usageData.remainingBytes === 524288000, `Expected quota restored, got ${usageData.remainingBytes}`);
      assert(usageData.documentCount === 0, `Expected 0 documents, got ${usageData.documentCount}`);

      results.push({ name: "7. Document deletion and atomic quota restoration", passed: true });
      console.log("PASS: 7. Document deletion and atomic quota restoration");
    } catch (err: any) {
      results.push({ name: "7. Document deletion and atomic quota restoration", passed: false, error: err.message });
      console.error("FAIL: 7. Document deletion and atomic quota restoration -", err.message);
    }
  } finally {
    // Cleanup test users and documents
    await prisma.document.deleteMany({
      where: {
        user: {
          email: { in: [freeUserEmail, subUserAEmail, subUserBEmail, expiredUserEmail] },
        },
      },
    }).catch(() => {});

    await prisma.refreshToken.deleteMany({
      where: {
        user: {
          email: { in: [freeUserEmail, subUserAEmail, subUserBEmail, expiredUserEmail] },
        },
      },
    }).catch(() => {});

    await prisma.user.deleteMany({
      where: {
        email: { in: [freeUserEmail, subUserAEmail, subUserBEmail, expiredUserEmail] },
      },
    }).catch(() => {});

    server.close();
  }

  console.log("\n=================================================");
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  console.log(`Results: ${passed}/${total} PASSED`);
  console.log("=================================================\n");

  if (passed !== total) {
    process.exit(1);
  }
}

runCloudStorageTestSuite().catch((err) => {
  console.error("Unexpected test suite failure:", err);
  process.exit(1);
});
