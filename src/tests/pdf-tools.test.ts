import http from "http";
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

// Generates a minimal 1x1 PNG image buffer
function createSamplePng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  );
}

function toBlob(buffer: Buffer | string, type = "application/pdf"): Blob {
  return new Blob([buffer as any], { type });
}

async function runPhase2PdfTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs Mobile — Phase 2 PDF Core Engine Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUserEmail = `phase2-pdf-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";
  let token = "";
  let sampleDocId = "";

  try {
    // -------------------------------------------------------------
    // Setup: Register and upgrade test user
    // -------------------------------------------------------------
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testUserEmail,
        password: testPassword,
        fullName: "Phase 2 Tester",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regData = (await regRes.json()) as any;
    token = regData.accessToken;
    assert(!!token, "User access token received");

    await prisma.user.update({
      where: { email: testUserEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
      },
    });

    // -------------------------------------------------------------
    // Test 1: POST /api/pdf/merge - Merge 2 valid PDFs
    // -------------------------------------------------------------
    try {
      const pdf1 = await createSamplePdf(2, "DocA");
      const pdf2 = await createSamplePdf(3, "DocB");

      const fd = new FormData();
      fd.append("files", toBlob(pdf1), "docA.pdf");
      fd.append("files", toBlob(pdf2), "docB.pdf");
      fd.append("title", "Merged Phase 2 Doc");

      const res = await fetch(`${baseUrl}/pdf/merge`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 201, `Status 201 expected, got ${res.status}`);
      assert(body.document.totalPages === 5, `Expected 5 pages, got ${body.document.totalPages}`);
      sampleDocId = body.document.id;
      results.push({ name: "1. POST /api/pdf/merge merges multiple PDFs successfully", passed: true });
    } catch (e: any) {
      results.push({ name: "1. POST /api/pdf/merge merges multiple PDFs successfully", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 2: POST /api/pdf/split - Split every page
    // -------------------------------------------------------------
    try {
      const samplePdf = await createSamplePdf(3, "SplitTest");
      const fd = new FormData();
      fd.append("file", toBlob(samplePdf), "split_source.pdf");
      fd.append("mode", "every_page");

      const res = await fetch(`${baseUrl}/pdf/split`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 201, `Status 201 expected, got ${res.status}`);
      assert(body.totalDocuments === 3, `Expected 3 documents, got ${body.totalDocuments}`);
      assert(body.documents[0].pageCount === 1, "Each document has 1 page");
      results.push({ name: "2. POST /api/pdf/split splits document into individual pages", passed: true });
    } catch (e: any) {
      results.push({ name: "2. POST /api/pdf/split splits document into individual pages", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 3: POST /api/pdf/split - Split by custom ranges
    // -------------------------------------------------------------
    try {
      const samplePdf = await createSamplePdf(5, "RangeSplitTest");
      const fd = new FormData();
      fd.append("file", toBlob(samplePdf), "range_split.pdf");
      fd.append("mode", "ranges");
      fd.append("ranges", "1-2, 3-5");

      const res = await fetch(`${baseUrl}/pdf/split`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 201, `Status 201 expected, got ${res.status}`);
      assert(body.totalDocuments === 2, `Expected 2 parts, got ${body.totalDocuments}`);
      assert(body.documents[0].pageCount === 2, "Part 1 has 2 pages");
      assert(body.documents[1].pageCount === 3, "Part 2 has 3 pages");
      results.push({ name: "3. POST /api/pdf/split splits document by custom ranges", passed: true });
    } catch (e: any) {
      results.push({ name: "3. POST /api/pdf/split splits document by custom ranges", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 4: POST /api/pdf/remove-pages - Remove page 2 of 4
    // -------------------------------------------------------------
    try {
      const samplePdf = await createSamplePdf(4, "RemovePagesTest");
      const fd = new FormData();
      fd.append("file", toBlob(samplePdf), "remove_source.pdf");
      fd.append("pagesToRemove", "2");

      const res = await fetch(`${baseUrl}/pdf/remove-pages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 200, `Status 200 expected, got ${res.status}`);
      assert(body.document.totalPages === 3, `Expected 3 remaining pages, got ${body.document.totalPages}`);
      results.push({ name: "4. POST /api/pdf/remove-pages deletes designated pages", passed: true });
    } catch (e: any) {
      results.push({ name: "4. POST /api/pdf/remove-pages deletes designated pages", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 5: POST /api/pdf/remove-pages - Reject removing all pages
    // -------------------------------------------------------------
    try {
      const samplePdf = await createSamplePdf(2, "RemoveAllTest");
      const fd = new FormData();
      fd.append("file", toBlob(samplePdf), "remove_all.pdf");
      fd.append("pagesToRemove", "1,2");

      const res = await fetch(`${baseUrl}/pdf/remove-pages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      assert(res.status === 400, `Expected 400 when removing all pages, got ${res.status}`);
      results.push({ name: "5. POST /api/pdf/remove-pages rejects removing all pages", passed: true });
    } catch (e: any) {
      results.push({ name: "5. POST /api/pdf/remove-pages rejects removing all pages", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 6: POST /api/pdf/extract-pages - Extract pages 1 and 3 of 4
    // -------------------------------------------------------------
    try {
      const samplePdf = await createSamplePdf(4, "ExtractPagesTest");
      const fd = new FormData();
      fd.append("file", toBlob(samplePdf), "extract_source.pdf");
      fd.append("ranges", "1, 3");

      const res = await fetch(`${baseUrl}/pdf/extract-pages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 201, `Status 201 expected, got ${res.status}`);
      assert(body.document.totalPages === 2, `Expected 2 extracted pages, got ${body.document.totalPages}`);
      results.push({ name: "6. POST /api/pdf/extract-pages creates new PDF with selected pages", passed: true });
    } catch (e: any) {
      results.push({ name: "6. POST /api/pdf/extract-pages creates new PDF with selected pages", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 7: POST /api/pdf/organize - Reorder and rotate pages
    // -------------------------------------------------------------
    try {
      const samplePdf = await createSamplePdf(3, "OrganizeTest");
      const fd = new FormData();
      fd.append("file", toBlob(samplePdf), "organize_source.pdf");
      // Reorder to 3, 1, 2 and rotate page 1 by 90
      fd.append(
        "specs",
        JSON.stringify([
          { pageIndex: 2, rotation: 0 },
          { pageIndex: 0, rotation: 90 },
          { pageIndex: 1, rotation: 180 },
        ])
      );

      const res = await fetch(`${baseUrl}/pdf/organize`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 200, `Status 200 expected, got ${res.status}`);
      assert(body.document.totalPages === 3, `Expected 3 pages, got ${body.document.totalPages}`);
      results.push({ name: "7. POST /api/pdf/organize reorders and rotates pages", passed: true });
    } catch (e: any) {
      results.push({ name: "7. POST /api/pdf/organize reorders and rotates pages", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 8: POST /api/pdf/scan-to-pdf - Convert images to multi-page PDF
    // -------------------------------------------------------------
    try {
      const img1 = createSamplePng();
      const img2 = createSamplePng();

      const fd = new FormData();
      fd.append("images", toBlob(img1, "image/png"), "scan1.png");
      fd.append("images", toBlob(img2, "image/png"), "scan2.png");
      fd.append("title", "My Scanned Document");

      const res = await fetch(`${baseUrl}/pdf/scan-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });

      const body = (await res.json()) as any;
      assert(res.status === 201, `Status 201 expected, got ${res.status}`);
      assert(body.document.totalPages === 2, `Expected 2 pages, got ${body.document.totalPages}`);
      results.push({ name: "8. POST /api/pdf/scan-to-pdf converts images to multi-page PDF", passed: true });
    } catch (e: any) {
      results.push({ name: "8. POST /api/pdf/scan-to-pdf converts images to multi-page PDF", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 9: Cloud documentId processing
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/pdf/remove-pages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          documentId: sampleDocId,
          pagesToRemove: [1],
        }),
      });

      const body = (await res.json()) as any;
      assert(res.status === 200, `Status 200 expected, got ${res.status}`);
      assert(body.document.totalPages === 4, `Expected 4 pages remaining, got ${body.document.totalPages}`);
      results.push({ name: "9. Cloud documentId parameter processes existing vault files", passed: true });
    } catch (e: any) {
      results.push({ name: "9. Cloud documentId parameter processes existing vault files", passed: false, error: e.message });
    }

    // -------------------------------------------------------------
    // Test 10: Unauthorized access rejection (No Token)
    // -------------------------------------------------------------
    try {
      const res = await fetch(`${baseUrl}/pdf/split`, {
        method: "POST",
      });
      assert(res.status === 401, `Expected 401 Unauthorized, got ${res.status}`);
      results.push({ name: "10. PDF endpoints reject unauthenticated requests", passed: true });
    } catch (e: any) {
      results.push({ name: "10. PDF endpoints reject unauthenticated requests", passed: false, error: e.message });
    }
  } finally {
    // Cleanup test user and created records
    try {
      await prisma.user.delete({ where: { email: testUserEmail } });
    } catch {}
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("\n==================== Test Results ====================");
  let passedCount = 0;
  for (const r of results) {
    if (r.passed) {
      console.log(`  ✓ ${r.name}`);
      passedCount++;
    } else {
      console.log(`  ✗ ${r.name} — Error: ${r.error}`);
    }
  }
  console.log("======================================================");
  console.log(`\n${passedCount}/${results.length} Phase 2 PDF tests passed! 🚀\n`);

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runPhase2PdfTestSuite().catch((e) => {
  console.error("Test runner failed:", e);
  process.exit(1);
});
