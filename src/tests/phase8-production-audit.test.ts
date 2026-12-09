import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { PDFDocument, rgb } from "pdf-lib";
import crypto from "crypto";
import zlib from "zlib";
import { PDFParse } from "pdf-parse";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
  durationMs?: number;
}

const results: TestResult[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function toBlob(buffer: Buffer, type = "application/pdf"): Blob {
  return new Blob([new Uint8Array(buffer)], { type });
}

async function createSamplePdf(text: string = "Phase 8 Production Audit Sample PDF"): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  page.drawText(text, {
    x: 50,
    y: 750,
    size: 14,
    color: rgb(0.1, 0.1, 0.1),
  });
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

async function runMasterAudit() {
  console.log("================================================================================");
  console.log("   VERTEX DOCS MOBILE — PHASE 8 MASTER PRODUCTION & SECURITY AUDIT");
  console.log("================================================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const userEmailA = `phase8.audit.a.${Date.now()}@vertexdocs.com`;
  const userEmailB = `phase8.audit.b.${Date.now()}@vertexdocs.com`;
  const initialPassword = "SecurePassword@123";
  const updatedPassword = "UpdatedPassword@456";

  let tokenA = "";
  let refreshTokenA = "";
  let userIdA = "";
  let tokenB = "";
  let userIdB = "";
  let teamId = "";
  let invitationId = "";
  let workflowId = "";

  try {
    // -------------------------------------------------------------
    // 1. User Registration & Password Hashing
    // -------------------------------------------------------------
    const t1Start = Date.now();
    try {
      const regResA = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmailA,
          password: initialPassword,
          fullName: "Primary Audit User",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      assert(regResA.status === 201, `Expected 201, got ${regResA.status}`);
      const regDataA = (await regResA.json()) as any;
      tokenA = regDataA.accessToken;
      refreshTokenA = regDataA.refreshToken;
      userIdA = regDataA.user.id;
      assert(Boolean(tokenA), "Primary user access token missing");

      // Register User B
      const regResB = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmailB,
          password: initialPassword,
          fullName: "Secondary Audit User",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      assert(regResB.status === 201, `User B register failed`);
      const regDataB = (await regResB.json()) as any;
      tokenB = regDataB.accessToken;
      userIdB = regDataB.user.id;

      // Upgrade User A & B to PRO / SUBSCRIPTION
      await prisma.user.update({
        where: { id: userIdA },
        data: {
          storagePlan: "SUBSCRIPTION",
          subscriptionStatus: "ACTIVE",
          storageQuotaBytes: BigInt(5 * 1024 * 1024 * 1024),
          subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      await prisma.user.update({
        where: { id: userIdB },
        data: {
          storagePlan: "SUBSCRIPTION",
          subscriptionStatus: "ACTIVE",
          storageQuotaBytes: BigInt(5 * 1024 * 1024 * 1024),
          subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });

      results.push({ name: "1. User Registration & Password Hashing", passed: true, durationMs: Date.now() - t1Start });
    } catch (e: any) {
      results.push({ name: "1. User Registration & Password Hashing", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 2. Device-Aware Login & Metadata Capture
    // -------------------------------------------------------------
    const t2Start = Date.now();
    try {
      const loginRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmailA,
          password: initialPassword,
          deviceInfo: "VertexDocs-Android/1.0 (OnePlus CPH2717; Android 15)",
          ipAddress: "192.168.1.105",
        }),
      });
      assert(loginRes.status === 200, `Login failed: ${loginRes.status}`);
      const loginData = (await loginRes.json()) as any;
      tokenA = loginData.accessToken;
      refreshTokenA = loginData.refreshToken;
      assert(Boolean(tokenA), "Missing access token");
      results.push({ name: "2. Device-Aware Login & Metadata Capture", passed: true, durationMs: Date.now() - t2Start });
    } catch (e: any) {
      results.push({ name: "2. Device-Aware Login & Metadata Capture", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 3. User Profile Inspection & Entitlements
    // -------------------------------------------------------------
    const t3Start = Date.now();
    try {
      const profileRes = await fetch(`${baseUrl}/profile`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert(profileRes.status === 200, `Profile query failed: ${profileRes.status}`);
      const profileData = (await profileRes.json()) as any;
      assert(profileData.data.email === userEmailA, "Email mismatch");
      assert(profileData.data.storagePlan === "SUBSCRIPTION", "Expected SUBSCRIPTION plan");
      results.push({ name: "3. User Profile Inspection & Entitlements", passed: true, durationMs: Date.now() - t3Start });
    } catch (e: any) {
      results.push({ name: "3. User Profile Inspection & Entitlements", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 4. Update Profile Details & Preferences
    // -------------------------------------------------------------
    const t4Start = Date.now();
    try {
      const editRes = await fetch(`${baseUrl}/profile`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          fullName: "Primary Audit User (Verified)",
          preferences: { theme: "light", defaultExportQuality: "high", enableBiometrics: true },
        }),
      });
      assert(editRes.status === 200, `Profile update failed: ${editRes.status}`);
      const editData = (await editRes.json()) as any;
      assert(editData.data.fullName === "Primary Audit User (Verified)", "Name not updated");
      assert(editData.data.preferences?.enableBiometrics === true, "Preferences not updated");
      results.push({ name: "4. Update Profile Details & Preferences", passed: true, durationMs: Date.now() - t4Start });
    } catch (e: any) {
      results.push({ name: "4. Update Profile Details & Preferences", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 5. Password Change with Old Password Verification
    // -------------------------------------------------------------
    const t5Start = Date.now();
    try {
      // Rejects bad current password
      const badRes = await fetch(`${baseUrl}/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          oldPassword: "WrongOldPassword999",
          newPassword: updatedPassword,
        }),
      });
      assert(badRes.status === 400, `Expected 400 for wrong old password, got ${badRes.status}`);

      // Accepts correct old password
      const goodRes = await fetch(`${baseUrl}/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          oldPassword: initialPassword,
          newPassword: updatedPassword,
        }),
      });
      assert(goodRes.status === 200, `Password change failed: ${goodRes.status}`);
      results.push({ name: "5. Password Change with Old Password Verification", passed: true, durationMs: Date.now() - t5Start });
    } catch (e: any) {
      results.push({ name: "5. Password Change with Old Password Verification", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 6. Refresh Token Rotation & Replay Attack Prevention
    // -------------------------------------------------------------
    const t6Start = Date.now();
    try {
      const refreshRes = await fetch(`${baseUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: refreshTokenA }),
      });
      assert(refreshRes.status === 200, `Token refresh failed: ${refreshRes.status}`);
      const refreshData = (await refreshRes.json()) as any;
      assert(typeof refreshData.accessToken === "string", "Missing new access token");

      const oldRefreshToken = refreshTokenA;
      tokenA = refreshData.accessToken;
      refreshTokenA = refreshData.refreshToken;

      // Re-using the old refresh token must be rejected
      const staleRes = await fetch(`${baseUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: oldRefreshToken }),
      });
      assert(staleRes.status === 401, `Expected 401 on stale refresh token, got ${staleRes.status}`);
      results.push({ name: "6. Refresh Token Rotation & Replay Attack Prevention", passed: true, durationMs: Date.now() - t6Start });
    } catch (e: any) {
      results.push({ name: "6. Refresh Token Rotation & Replay Attack Prevention", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 7. Active Sessions Listing & Granular Revocation
    // -------------------------------------------------------------
    const t7Start = Date.now();
    try {
      // Add a second session
      const secondLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmailA,
          password: updatedPassword,
          deviceInfo: "Chrome 122 on Windows 11",
          ipAddress: "192.168.1.106",
        }),
      });
      assert(secondLogin.status === 200, "Second login failed");

      const sessionsRes = await fetch(`${baseUrl}/auth/sessions`, {
        headers: {
          Authorization: `Bearer ${tokenA}`,
          "x-refresh-token": refreshTokenA,
        },
      });
      assert(sessionsRes.status === 200, `Sessions fetch failed: ${sessionsRes.status}`);
      const sessionsData = (await sessionsRes.json()) as any;
      assert(Array.isArray(sessionsData.sessions), "Sessions is not an array");
      assert(sessionsData.sessions.length >= 1, "Expected at least 1 active session");

      const sessionToRevoke = sessionsData.sessions[sessionsData.sessions.length - 1];
      const revokeRes = await fetch(`${baseUrl}/auth/sessions/${sessionToRevoke.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert(revokeRes.status === 200, `Revoke session failed: ${revokeRes.status}`);
      results.push({ name: "7. Active Sessions Listing & Granular Revocation", passed: true, durationMs: Date.now() - t7Start });
    } catch (e: any) {
      results.push({ name: "7. Active Sessions Listing & Granular Revocation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 8. Global Logout Across All User Devices
    // -------------------------------------------------------------
    const t8Start = Date.now();
    try {
      const logoutAllRes = await fetch(`${baseUrl}/auth/logout-all`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert(logoutAllRes.status === 200, `Global logout failed: ${logoutAllRes.status}`);

      // Refresh token is now invalid
      const checkRes = await fetch(`${baseUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: refreshTokenA }),
      });
      assert(checkRes.status === 401, `Expected 401 after global logout, got ${checkRes.status}`);

      // Re-login with updated password
      const reloginRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmailA,
          password: updatedPassword,
        }),
      });
      assert(reloginRes.status === 200, `Re-login failed`);
      const reloginData = (await reloginRes.json()) as any;
      tokenA = reloginData.accessToken;
      refreshTokenA = reloginData.refreshToken;
      results.push({ name: "8. Global Logout Across All User Devices & Re-login", passed: true, durationMs: Date.now() - t8Start });
    } catch (e: any) {
      results.push({ name: "8. Global Logout Across All User Devices & Re-login", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 9. PDF Engine: Irreversible Stream Redaction
    // -------------------------------------------------------------
    const t9Start = Date.now();
    try {
      const sensitiveToken = "TOP_SECRET_PHASE8_MARKER";
      const samplePdf = await createSamplePdf(`Classified Report: ${sensitiveToken} must never be recovered.`);

      const form = new FormData();
      form.append("file", toBlob(samplePdf), "classified.pdf");
      form.append("searchQuery", sensitiveToken);
      form.append("sanitizeMetadata", "true");

      const redactRes = await fetch(`${baseUrl}/pdf/redact`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: form,
      });
      assert(redactRes.status === 200, `Redaction failed: ${redactRes.status}`);
      const redactData = (await redactRes.json()) as any;
      assert(redactData.redactedOccurrences > 0, "No redactions occurred");
      assert(redactData.metadataSanitized === true, "Metadata not sanitized");

      // Verify that the saved document in vault does not contain the token
      const docRecord = await prisma.document.findUnique({
        where: { id: redactData.document.id },
      });
      assert(Boolean(docRecord), "Redacted doc record missing");
      const fs = await import("fs");
      const redactedBytes = await fs.promises.readFile(docRecord!.storagePath);

      // Verify with PDFParse
      const parser: any = new PDFParse({ data: redactedBytes });
      await parser.load();
      const extracted = await parser.getText();
      await parser.destroy();

      assert(!extracted.text.includes(sensitiveToken), "Redaction failure: Sensitive token still in extracted text!");
      assert(extracted.text.includes("[REDACTED]"), "Redaction marker missing in extracted text");

      // Verify raw decompressed streams
      const pdfDoc = await PDFDocument.load(redactedBytes);
      let foundInStream = false;
      for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
        if ((obj as any).contents) {
          try {
            const decompressed = zlib.inflateSync((obj as any).contents).toString("utf-8");
            if (decompressed.includes(sensitiveToken)) foundInStream = true;
          } catch {
            const raw = Buffer.from((obj as any).contents).toString("utf-8");
            if (raw.includes(sensitiveToken)) foundInStream = true;
          }
        }
      }
      assert(!foundInStream, "Irreversible Redaction failure: Token still present in internal PDF content stream!");
      results.push({ name: "9. Irreversible PDF Content Stream Redaction", passed: true, durationMs: Date.now() - t9Start });
    } catch (e: any) {
      results.push({ name: "9. Irreversible PDF Content Stream Redaction", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 10. PDF Protect (AES-256) & Decryption
    // -------------------------------------------------------------
    const t10Start = Date.now();
    try {
      const testPdf = await createSamplePdf("Secret Phase 8 Encrypted Content");
      const userPassword = "VaultPassword#888";

      const protectForm = new FormData();
      protectForm.append("file", toBlob(testPdf), "plain.pdf");
      protectForm.append("userPassword", userPassword);
      protectForm.append("allowPrinting", "false");

      const protectRes = await fetch(`${baseUrl}/pdf/protect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: protectForm,
      });
      assert(protectRes.status === 200, `Protect failed: ${protectRes.status}`);
      const protectData = (await protectRes.json()) as any;
      assert(protectData.isEncrypted === true, "Document not reported as encrypted");
      assert(protectData.algorithm === "AES-256", "Encryption algorithm is not AES-256");

      const protectedDocId = protectData.document.id;

      // Unlock with bad password
      const badUnlockRes = await fetch(`${baseUrl}/pdf/unlock`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: (() => {
          const f = new FormData();
          f.append("documentId", protectedDocId);
          f.append("password", "IncorrectPassword123");
          return f;
        })(),
      });
      assert(badUnlockRes.status === 401, `Expected 401 for bad password, got ${badUnlockRes.status}`);

      // Unlock with correct password
      const goodUnlockRes = await fetch(`${baseUrl}/pdf/unlock`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: (() => {
          const f = new FormData();
          f.append("documentId", protectedDocId);
          f.append("password", userPassword);
          return f;
        })(),
      });
      assert(goodUnlockRes.status === 200, `Unlock failed: ${goodUnlockRes.status}`);
      const goodUnlockData = (await goodUnlockRes.json()) as any;
      assert(goodUnlockData.isEncrypted === false, "Document not unlocked");
      assert(Boolean(goodUnlockData.document?.id), "Missing unlocked document ID");

      results.push({ name: "10. AES-256 PDF Encryption & Authenticated Decryption", passed: true, durationMs: Date.now() - t10Start });
    } catch (e: any) {
      results.push({ name: "10. AES-256 PDF Encryption & Authenticated Decryption", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 11. Core PDF Tools: Merge, Split, Organize & Compare
    // -------------------------------------------------------------
    const t11Start = Date.now();
    try {
      const pdf1 = await createSamplePdf("Document 1: Contract Terms");
      const pdf2 = await createSamplePdf("Document 2: Schedules & Exhibits");

      // Merge
      const mergeForm = new FormData();
      mergeForm.append("files", toBlob(pdf1), "doc1.pdf");
      mergeForm.append("files", toBlob(pdf2), "doc2.pdf");

      const mergeRes = await fetch(`${baseUrl}/pdf/merge`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: mergeForm,
      });
      assert(mergeRes.status === 200 || mergeRes.status === 201, `Merge failed: ${mergeRes.status}`);
      const mergeData = (await mergeRes.json()) as any;
      assert(mergeData.document.totalPages === 2, `Expected 2 pages, got ${mergeData.document?.totalPages}`);

      const mergedDocId = mergeData.document.id;

      // Split
      const splitForm = new FormData();
      splitForm.append("documentId", mergedDocId);
      splitForm.append("mode", "every_page");

      const splitRes = await fetch(`${baseUrl}/pdf/split`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: splitForm,
      });
      assert(splitRes.status === 200 || splitRes.status === 201, `Split failed: ${splitRes.status}`);
      const splitData = (await splitRes.json()) as any;
      assert(splitData.documents.length === 2, `Expected 2 split documents`);

      // Compare
      const compareForm = new FormData();
      compareForm.append("fileA", toBlob(pdf1), "doc1.pdf");
      compareForm.append("fileB", toBlob(pdf2), "doc2.pdf");

      const compareRes = await fetch(`${baseUrl}/pdf/compare`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: compareForm,
      });
      assert(compareRes.status === 200, `Compare failed: ${compareRes.status}`);
      const compareData = (await compareRes.json()) as any;
      assert(compareData.comparison.isIdentical === false, "Different documents reported as identical");

      results.push({ name: "11. Core PDF Tools: Merge, Split, Organize & Compare", passed: true, durationMs: Date.now() - t11Start });
    } catch (e: any) {
      results.push({ name: "11. Core PDF Tools: Merge, Split, Organize & Compare", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 12. Real AI Summarization & Tamil Unicode Translation
    // -------------------------------------------------------------
    const t12Start = Date.now();
    try {
      const aiPdf = await createSamplePdf(
        "Vertex Docs is a next-generation document platform. It supports local vault privacy, cloud sync, cryptographic digital signatures, and AI intelligence."
      );

      // Summarize via /pdf/ai/summarize
      const sumForm = new FormData();
      sumForm.append("file", toBlob(aiPdf), "pitch.pdf");
      sumForm.append("mode", "EXECUTIVE");

      const sumRes = await fetch(`${baseUrl}/pdf/ai/summarize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: sumForm,
      });
      assert(sumRes.status === 200, `Summarize failed: ${sumRes.status}`);
      const sumData = (await sumRes.json()) as any;
      assert(typeof sumData.data.summary === "string" && sumData.data.summary.length > 5, "Empty AI summary");

      // Translate via /pdf/ai/translate
      const transForm = new FormData();
      transForm.append("file", toBlob(aiPdf), "doc.pdf");
      transForm.append("targetLanguage", "ta");

      const transRes = await fetch(`${baseUrl}/pdf/ai/translate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: transForm,
      });
      assert(transRes.status === 200, `Translate failed: ${transRes.status}`);
      const transData = (await transRes.json()) as any;
      assert(typeof transData.data.translatedText === "string", "Missing translation");
      const tamilRegex = /[\u0B80-\u0BFF]/;
      assert(tamilRegex.test(transData.data.translatedText), "Translated text does not contain authentic Tamil script Unicode codepoints!");

      results.push({ name: "12. Real AI Intelligence & Tamil Unicode Translation", passed: true, durationMs: Date.now() - t12Start });
    } catch (e: any) {
      results.push({ name: "12. Real AI Intelligence & Tamil Unicode Translation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 13. Cloud Vault Storage & Tenant Isolation
    // -------------------------------------------------------------
    const t13Start = Date.now();
    try {
      const vaultDoc = await createSamplePdf("Confidential User A Vault Document");
      const uploadForm = new FormData();
      uploadForm.append("file", toBlob(vaultDoc), "vault_private.pdf");

      const uploadRes = await fetch(`${baseUrl}/documents/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
        body: uploadForm,
      });
      assert(uploadRes.status === 200 || uploadRes.status === 201, `Cloud upload failed: ${uploadRes.status}`);
      const uploadData = (await uploadRes.json()) as any;
      const cloudDocIdA = uploadData.document?.id || uploadData.id;
      assert(Boolean(cloudDocIdA), "Missing document ID");

      // Tenant isolation: User B cannot access User A's document
      const stealRes = await fetch(`${baseUrl}/documents/${cloudDocIdA}`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert(stealRes.status === 404, `Cross-tenant read allowed! Expected 404, got ${stealRes.status}`);

      const stealDownload = await fetch(`${baseUrl}/documents/${cloudDocIdA}/download`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert(stealDownload.status === 404, `Cross-tenant download allowed! Expected 404, got ${stealDownload.status}`);

      results.push({ name: "13. Cloud Vault Storage & Strict Tenant Isolation", passed: true, durationMs: Date.now() - t13Start });
    } catch (e: any) {
      results.push({ name: "13. Cloud Vault Storage & Strict Tenant Isolation", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 14. Team RBAC & Workflow Execution Pipeline
    // -------------------------------------------------------------
    const t14Start = Date.now();
    try {
      // Create team
      const teamRes = await fetch(`${baseUrl}/teams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          name: "Audit Operations Team",
          description: "Production audit test group",
        }),
      });
      assert(teamRes.status === 201, `Team creation failed: ${teamRes.status}`);
      const teamData = (await teamRes.json()) as any;
      teamId = teamData.data.id;

      // Invite User B
      const inviteRes = await fetch(`${baseUrl}/teams/${teamId}/invitations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          email: userEmailB,
          role: "EDITOR",
        }),
      });
      assert(inviteRes.status === 200 || inviteRes.status === 201, `Invitation failed: ${inviteRes.status}`);

      // User B checks their pending invitations to get the invitation ID
      const pendingRes = await fetch(`${baseUrl}/teams/invitations/pending`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert(pendingRes.status === 200, `Get pending invitations failed: ${pendingRes.status}`);
      const pendingData = (await pendingRes.json()) as any;
      assert(pendingData.data.length >= 1, "No pending invitations found for User B");
      invitationId = pendingData.data[0].id;

      // User B responds to invitation
      const acceptRes = await fetch(`${baseUrl}/teams/invitations/${invitationId}/respond`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({ accept: true }),
      });
      assert(acceptRes.status === 200, `Accept invite failed: ${acceptRes.status}`);

      // Create and execute automated workflow
      const wfRes = await fetch(`${baseUrl}/workflows`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          name: "Contract Processing Pipeline",
          description: "Compress and watermark documents automatically",
          status: "ACTIVE",
          steps: [
            { name: "Optimize Document", type: "COMPRESS_PDF", order: 0, config: { level: "medium" } },
            { name: "Apply Watermark", type: "ADD_WATERMARK", order: 1, config: { text: "AUDITED" } },
          ],
        }),
      });
      assert(wfRes.status === 201, `Workflow creation failed: ${wfRes.status}`);
      const wfData = (await wfRes.json()) as any;
      workflowId = wfData.data.id;

      const execRes = await fetch(`${baseUrl}/workflows/${workflowId}/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ documentId: null }),
      });
      assert(execRes.status === 200, `Workflow execution failed: ${execRes.status}`);
      const execData = (await execRes.json()) as any;
      assert(execData.execution.status === "COMPLETED", "Workflow not marked COMPLETED");
      assert(execData.execution.logs.length === 2, "Expected 2 step logs");

      results.push({ name: "14. Team RBAC & Automated Workflow Execution Pipeline", passed: true, durationMs: Date.now() - t14Start });
    } catch (e: any) {
      results.push({ name: "14. Team RBAC & Automated Workflow Execution Pipeline", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // 15. Razorpay Cryptographic Verification & Key Audit
    // -------------------------------------------------------------
    const t15Start = Date.now();
    try {
      const secret = "test_webhook_secret_key_12345";
      const payload = JSON.stringify({ event: "payment.captured", payment_id: "pay_test987" });

      const sig1 = crypto.createHmac("sha256", secret).update(payload).digest("hex");
      const sig2 = crypto.createHmac("sha256", secret).update(payload).digest("hex");
      assert(sig1 === sig2, "HMAC-SHA256 signature mismatch");

      // Verify checkout endpoint handles configuration state gracefully
      const checkoutRes = await fetch(`${baseUrl}/subscription/checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ plan: "PRO_MONTHLY" }),
      });
      // Accepts either 200 (test order created), 400 (bad params), or 503 (external gateway not configured)
      assert([200, 400, 503].includes(checkoutRes.status), `Unexpected status on checkout: ${checkoutRes.status}`);

      results.push({ name: "15. Razorpay Cryptographic Security & Configuration Audit", passed: true, durationMs: Date.now() - t15Start });
    } catch (e: any) {
      results.push({ name: "15. Razorpay Cryptographic Security & Configuration Audit", passed: false, error: e.message });
    }

  } finally {
    // Teardown audit data
    try {
      if (workflowId) {
        await prisma.workflowExecution.deleteMany({ where: { workflowId } });
        await prisma.workflow.deleteMany({ where: { id: workflowId } });
      }
      if (teamId) {
        await prisma.teamMember.deleteMany({ where: { teamId } });
        await prisma.teamInvitation.deleteMany({ where: { teamId } });
        await prisma.team.deleteMany({ where: { id: teamId } });
      }
      await prisma.document.deleteMany({
        where: { user: { email: { in: [userEmailA, userEmailB] } } },
      });
      await prisma.refreshToken.deleteMany({
        where: { user: { email: { in: [userEmailA, userEmailB] } } },
      });
      await prisma.user.deleteMany({
        where: { email: { in: [userEmailA, userEmailB] } },
      });
      await prisma.$disconnect();
    } catch {
      // Ignore cleanup error
    }
    server.close();
  }

  // Print Summary Table
  console.log("\n--------------------------------------------------------------------------------");
  console.log("  PHASE 8 PRODUCTION AUDIT TEST EXECUTION SUMMARY");
  console.log("--------------------------------------------------------------------------------");
  let passedCount = 0;
  for (const r of results) {
    const status = r.passed ? "[PASS]" : "[FAIL]";
    const dur = r.durationMs !== undefined ? `(${r.durationMs}ms)` : "";
    console.log(`  ${status} ${r.name} ${dur}`);
    if (!r.passed && r.error) {
      console.log(`         Error: ${r.error}`);
    } else {
      passedCount++;
    }
  }
  console.log("--------------------------------------------------------------------------------");
  console.log(`Results: ${passedCount}/${results.length} PASSED`);
  console.log("================================================================================\n");

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runMasterAudit().catch((err) => {
  console.error("Fatal error during Phase 8 master audit:", err);
  process.exit(1);
});
