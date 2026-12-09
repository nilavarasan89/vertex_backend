import http from "http";
import fs from "fs";
import { PDFDocument, rgb } from "pdf-lib";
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

async function createSamplePdf(pageCount: number, label: string): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  for (let i = 1; i <= pageCount; i++) {
    const page = pdfDoc.addPage([400, 400]);
    page.drawText(`${label} - Page ${i}`, {
      x: 50,
      y: 350,
      size: 20,
      color: rgb(0.1, 0.2, 0.4),
    });
  }
  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

function toBlob(buffer: Buffer | string, type = "application/pdf"): Blob {
  return new Blob([buffer as any], { type });
}

async function runPdfTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs Mobile — PDF Merge & Document Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  // Create two distinct test users for isolation testing
  const userAEmail = `pdf-user-a-${Date.now()}@example.com`;
  const userBEmail = `pdf-user-b-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";

  let tokenUserA = "";
  let tokenUserB = "";
  let mergedDocIdUserA = "";

  try {
    // -------------------------------------------------------------
    // Setup: Register User A and User B
    // -------------------------------------------------------------
    const regResA = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userAEmail,
        password: testPassword,
        fullName: "User Alpha",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regDataA = (await regResA.json()) as any;
    tokenUserA = regDataA.accessToken;
    assert(!!tokenUserA, "User A access token received");

    const regResB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userBEmail,
        password: testPassword,
        fullName: "User Beta",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regDataB = (await regResB.json()) as any;
    tokenUserB = regDataB.accessToken;
    assert(!!tokenUserB, "User B access token received");

    // Upgrade test users to SUBSCRIPTION so cloud merge & download can be tested
    await prisma.user.updateMany({
      where: { email: { in: [userAEmail, userBEmail] } },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
      },
    });

    // -------------------------------------------------------------
    // Scenario 1: Merge 2 valid PDFs successfully
    // -------------------------------------------------------------
    try {
      const pdfBytes1 = await createSamplePdf(1, "Document 1");
      const pdfBytes2 = await createSamplePdf(2, "Document 2");

      const formData = new FormData();
      formData.append("files", toBlob(pdfBytes1), "doc1.pdf");
      formData.append("files", toBlob(pdfBytes2), "doc2.pdf");
      formData.append("title", "Alpha Combined Report");

      const res = await fetch(`${baseUrl}/documents/merge`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenUserA}`,
        },
        body: formData,
      });

      const data = (await res.json()) as any;
      assert(res.status === 201, `Expected status 201, got ${res.status}`);
      assert(data.document.title === "Alpha Combined Report", "Document title matches");
      assert(data.document.totalPages === 3, `Expected 3 total pages, got ${data.document.totalPages}`);
      assert(typeof data.document.fileSizeBytes === "number", "fileSizeBytes is a number");
      assert(data.document.fileSizeBytes > 0, "fileSizeBytes is positive");

      mergedDocIdUserA = data.document.id;

      // Verify Prisma database entry exists
      const dbDoc = await prisma.document.findUnique({ where: { id: mergedDocIdUserA } });
      assert(!!dbDoc, "Prisma record created in database");
      assert(fs.existsSync(dbDoc!.storagePath), "Physical file exists on disk");

      results.push({ name: "1. Merge 2 valid PDFs successfully", passed: true });
      console.log("PASS: 1. Merge 2 valid PDFs successfully");
    } catch (err: any) {
      results.push({ name: "1. Merge 2 valid PDFs successfully", passed: false, error: err.message });
      console.error("FAIL: 1. Merge 2 valid PDFs successfully -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 2: Merge 3+ PDFs in order
    // -------------------------------------------------------------
    try {
      const pdf1 = await createSamplePdf(2, "Chapter 1");
      const pdf2 = await createSamplePdf(3, "Chapter 2");
      const pdf3 = await createSamplePdf(1, "Chapter 3");

      const formData = new FormData();
      formData.append("files", toBlob(pdf1), "chap1.pdf");
      formData.append("files", toBlob(pdf2), "chap2.pdf");
      formData.append("files", toBlob(pdf3), "chap3.pdf");
      formData.append("title", "Complete Book");

      const res = await fetch(`${baseUrl}/documents/merge`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenUserA}`,
        },
        body: formData,
      });

      const data = (await res.json()) as any;
      assert(res.status === 201, `Expected status 201, got ${res.status}`);
      assert(data.document.totalPages === 6, `Expected 6 total pages, got ${data.document.totalPages}`);

      results.push({ name: "2. Merge 3+ PDFs in order", passed: true });
      console.log("PASS: 2. Merge 3+ PDFs in order");
    } catch (err: any) {
      results.push({ name: "2. Merge 3+ PDFs in order", passed: false, error: err.message });
      console.error("FAIL: 2. Merge 3+ PDFs in order -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 3: Rejection of non-PDF file
    // -------------------------------------------------------------
    try {
      const formData = new FormData();
      formData.append(
        "files",
        toBlob("Hello world text", "text/plain"),
        "notes.txt"
      );
      formData.append(
        "files",
        toBlob(await createSamplePdf(1, "Valid")),
        "valid.pdf"
      );

      const res = await fetch(`${baseUrl}/documents/merge`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenUserA}`,
        },
        body: formData,
      });

      const data = (await res.json()) as any;
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(data.error === "BadRequest", `Expected BadRequest error type, got ${data.error}`);

      results.push({ name: "3. Rejection of non-PDF file", passed: true });
      console.log("PASS: 3. Rejection of non-PDF file");
    } catch (err: any) {
      results.push({ name: "3. Rejection of non-PDF file", passed: false, error: err.message });
      console.error("FAIL: 3. Rejection of non-PDF file -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 4: Rejection of single file (<2 files)
    // -------------------------------------------------------------
    try {
      const formData = new FormData();
      formData.append(
        "files",
        toBlob(await createSamplePdf(1, "Single")),
        "single.pdf"
      );

      const res = await fetch(`${baseUrl}/documents/merge`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenUserA}`,
        },
        body: formData,
      });

      const data = (await res.json()) as any;
      assert(res.status === 400, `Expected 400, got ${res.status}`);
      assert(data.message.includes("2 PDF files"), `Expected message mentioning at least 2 files, got "${data.message}"`);

      results.push({ name: "4. Rejection of single file (<2 files)", passed: true });
      console.log("PASS: 4. Rejection of single file (<2 files)");
    } catch (err: any) {
      results.push({ name: "4. Rejection of single file (<2 files)", passed: false, error: err.message });
      console.error("FAIL: 4. Rejection of single file (<2 files) -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 5: Unauthorized request rejection (401)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/documents`);
      assert(res.status === 401, `Expected 401, got ${res.status}`);

      results.push({ name: "5. Unauthorized request rejection (401)", passed: true });
      console.log("PASS: 5. Unauthorized request rejection (401)");
    } catch (err: any) {
      results.push({ name: "5. Unauthorized request rejection (401)", passed: false, error: err.message });
      console.error("FAIL: 5. Unauthorized request rejection (401) -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 6: Multi-tenant cross-user isolation
    // -------------------------------------------------------------
    try {
      // User B attempts to access User A's document
      const resMeta = await fetch(`${baseUrl}/documents/${mergedDocIdUserA}`, {
        headers: { Authorization: `Bearer ${tokenUserB}` },
      });
      assert(resMeta.status === 404, `Expected 404 for User B reading User A doc, got ${resMeta.status}`);

      const resDownload = await fetch(`${baseUrl}/documents/${mergedDocIdUserA}/download`, {
        headers: { Authorization: `Bearer ${tokenUserB}` },
      });
      assert(resDownload.status === 404, `Expected 404 for User B downloading User A doc, got ${resDownload.status}`);

      results.push({ name: "6. Multi-tenant cross-user isolation", passed: true });
      console.log("PASS: 6. Multi-tenant cross-user isolation");
    } catch (err: any) {
      results.push({ name: "6. Multi-tenant cross-user isolation", passed: false, error: err.message });
      console.error("FAIL: 6. Multi-tenant cross-user isolation -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 7: Document download and PDF validity verification
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/documents/${mergedDocIdUserA}/download`, {
        headers: { Authorization: `Bearer ${tokenUserA}` },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(res.headers.get("content-type")?.includes("application/pdf") === true, "Content-Type is application/pdf");

      const arrayBuffer = await res.arrayBuffer();
      const downloadedBytes = Buffer.from(arrayBuffer);
      assert(downloadedBytes.length > 0, "Downloaded bytes non-empty");

      // Verify PDF magic header %PDF-
      const header = downloadedBytes.subarray(0, 5).toString("utf-8");
      assert(header === "%PDF-", `Expected PDF magic header %PDF-, got "${header}"`);

      // Verify PDF can be loaded and read by pdf-lib
      const loadedDoc = await PDFDocument.load(downloadedBytes);
      assert(loadedDoc.getPageCount() === 3, `Expected 3 pages in merged file, got ${loadedDoc.getPageCount()}`);

      results.push({ name: "7. Document download and PDF validity verification", passed: true });
      console.log("PASS: 7. Document download and PDF validity verification");
    } catch (err: any) {
      results.push({ name: "7. Document download and PDF validity verification", passed: false, error: err.message });
      console.error("FAIL: 7. Document download and PDF validity verification -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 8: Query token support for downloads
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/documents/${mergedDocIdUserA}/download?token=${tokenUserA}`);
      assert(res.status === 200, `Expected 200 via query token, got ${res.status}`);

      results.push({ name: "8. Query token support for downloads", passed: true });
      console.log("PASS: 8. Query token support for downloads");
    } catch (err: any) {
      results.push({ name: "8. Query token support for downloads", passed: false, error: err.message });
      console.error("FAIL: 8. Query token support for downloads -", err.message);
    }

    // -------------------------------------------------------------
    // Scenario 9: Document deletion
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/documents/${mergedDocIdUserA}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenUserA}` },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);

      // Verify DB record is gone
      const dbCheck = await prisma.document.findUnique({ where: { id: mergedDocIdUserA } });
      assert(!dbCheck, "Database record removed after deletion");

      results.push({ name: "9. Document deletion", passed: true });
      console.log("PASS: 9. Document deletion");
    } catch (err: any) {
      results.push({ name: "9. Document deletion", passed: false, error: err.message });
      console.error("FAIL: 9. Document deletion -", err.message);
    }
  } finally {
    // Clean up test users and documents
    try {
      await prisma.user.deleteMany({
        where: { email: { in: [userAEmail, userBEmail] } },
      });
    } catch (cleanupErr) {
      console.warn("Cleanup warning:", cleanupErr);
    }

    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("\n=================================================");
  console.log(`Results: ${results.filter((r) => r.passed).length}/${results.length} PASSED`);
  console.log("=================================================");

  const allPassed = results.every((r) => r.passed);
  if (!allPassed) {
    process.exit(1);
  }
}

runPdfTestSuite().catch((e) => {
  console.error("Test Suite Fatal Error:", e);
  process.exit(1);
});
