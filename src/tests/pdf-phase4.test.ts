import http from "http";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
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
    const page = pdfDoc.addPage([500, 700]);
    page.drawText(`${label} - Page ${i}\nThis is content on page ${i} for Phase 4 editing tests.`, {
      x: 50,
      y: 650,
      size: 14,
      color: rgb(0.1, 0.2, 0.4),
    });
  }
  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

async function createFormPdf(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([500, 700]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  page.drawText("Phase 4 Form Test", { x: 50, y: 650, size: 18, font });

  const form = pdfDoc.getForm();

  const nameField = form.createTextField("full_name");
  nameField.setText("John Doe");
  nameField.addToPage(page, { x: 50, y: 580, width: 200, height: 25 });

  const emailField = form.createTextField("email_address");
  emailField.setText("john@example.com");
  emailField.addToPage(page, { x: 50, y: 530, width: 200, height: 25 });

  const termsField = form.createCheckBox("agree_terms");
  termsField.check();
  termsField.addToPage(page, { x: 50, y: 480, width: 20, height: 20 });

  const roleField = form.createDropdown("role_select");
  roleField.addOptions(["Engineer", "Manager", "Designer"]);
  roleField.select("Engineer");
  roleField.addToPage(page, { x: 50, y: 430, width: 150, height: 25 });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

function createSamplePng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  );
}

function toBlob(buffer: Buffer | string, type = "application/pdf"): Blob {
  return new Blob([buffer as any], { type });
}

async function runPhase4PdfTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Phase 4 Advanced PDF Editing Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUserEmail = `phase4-pdf-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";
  let token = "";

  const userBEmail = `phase4-userb-${Date.now()}@example.com`;
  let tokenUserB = "";

  try {
    // 0. Register and upgrade user for testing Cloud Vault operations
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testUserEmail,
        password: testPassword,
        fullName: "Phase 4 Primary Tester",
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
        storageQuotaBytes: BigInt(5 * 1024 * 1024 * 1024),
      },
    });

    // Register User B for tenant isolation testing
    const regResB = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userBEmail,
        password: testPassword,
        fullName: "Phase 4 User B",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regDataB = (await regResB.json()) as any;
    tokenUserB = regDataB.accessToken;
    assert(!!tokenUserB, "User B token received");

    await prisma.user.update({
      where: { email: userBEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
        storageQuotaBytes: BigInt(5 * 1024 * 1024 * 1024),
      },
    });

    const sample1p = await createSamplePdf(1, "Phase4 Single Page");
    const sample3p = await createSamplePdf(3, "Phase4 Three Pages");
    const sampleForm = await createFormPdf();
    const samplePng = createSamplePng();

    // 1. ROTATE PDF: Single page 90 degrees
    try {
      const form = new FormData();
      form.append("file", toBlob(sample1p), "single.pdf");
      form.append("rotation", "90");

      const res = await fetch(`${baseUrl}/pdf/rotate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.rotatedPages.length === 1, "Rotated 1 page");
      assert(!!data.document.id, "Document saved in Cloud Vault");
      results.push({ name: "1. Rotate PDF: 1-page 90° rotation", passed: true });
    } catch (err: any) {
      results.push({ name: "1. Rotate PDF: 1-page 90° rotation", passed: false, error: err.message });
    }

    // 2. ROTATE PDF: Multi-page, specific page (page 2 only 180 degrees)
    try {
      const form = new FormData();
      form.append("file", toBlob(sample3p), "multi.pdf");
      form.append("rotation", "180");
      form.append("pages", "2");

      const res = await fetch(`${baseUrl}/pdf/rotate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.totalPages === 3, "Total pages 3");
      assert(data.rotatedPages.includes(2), "Page 2 rotated");
      assert(data.rotatedPages.length === 1, "Only page 2 was rotated");
      results.push({ name: "2. Rotate PDF: Selected page 180° rotation", passed: true });
    } catch (err: any) {
      results.push({ name: "2. Rotate PDF: Selected page 180° rotation", passed: false, error: err.message });
    }

    // 3. ROTATE PDF: Invalid angle rejection
    try {
      const form = new FormData();
      form.append("file", toBlob(sample1p), "single.pdf");
      form.append("rotation", "45");

      const res = await fetch(`${baseUrl}/pdf/rotate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      assert(res.status === 400, `Expected 400, got ${res.status}`);
      results.push({ name: "3. Rotate PDF: Invalid angle rejected (45°)", passed: true });
    } catch (err: any) {
      results.push({ name: "3. Rotate PDF: Invalid angle rejected (45°)", passed: false, error: err.message });
    }

    // 4. ADD PAGE NUMBERS: Custom format and position
    try {
      const form = new FormData();
      form.append("file", toBlob(sample3p), "doc.pdf");
      form.append("position", "bottom-center");
      form.append("format", "Page {n} of {total}");
      form.append("startNumber", "1");
      form.append("fontSize", "11");
      form.append("colorHex", "#333333");

      const res = await fetch(`${baseUrl}/pdf/page-numbers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.numberedPages.length === 3, "All 3 pages numbered");
      assert(!!data.document.id, "Saved to Cloud Vault");
      results.push({ name: "4. Add Page Numbers: Custom format & position", passed: true });
    } catch (err: any) {
      results.push({ name: "4. Add Page Numbers: Custom format & position", passed: false, error: err.message });
    }

    // 5. ADD PAGE NUMBERS: Selected pages only
    try {
      const form = new FormData();
      form.append("file", toBlob(sample3p), "doc.pdf");
      form.append("pages", "1,3");

      const res = await fetch(`${baseUrl}/pdf/page-numbers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.numberedPages.length === 2, "2 pages numbered");
      assert(data.numberedPages.includes(1) && data.numberedPages.includes(3), "Pages 1 & 3 numbered");
      results.push({ name: "5. Add Page Numbers: Selected page range (1,3)", passed: true });
    } catch (err: any) {
      results.push({ name: "5. Add Page Numbers: Selected page range (1,3)", passed: false, error: err.message });
    }

    // 6. ADD WATERMARK: Text watermark with opacity and angle
    try {
      const form = new FormData();
      form.append("file", toBlob(sample3p), "doc.pdf");
      form.append("type", "text");
      form.append("text", "CONFIDENTIAL - VERTEX");
      form.append("opacity", "0.25");
      form.append("rotationDegrees", "45");
      form.append("fontColorHex", "#5425E8");

      const res = await fetch(`${baseUrl}/pdf/watermark`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.watermarkedPages.length === 3, "Watermarked 3 pages");
      assert(!!data.document.id, "Saved to Cloud Vault");
      results.push({ name: "6. Add Watermark: Text watermark with custom opacity & angle", passed: true });
    } catch (err: any) {
      results.push({ name: "6. Add Watermark: Text watermark with custom opacity & angle", passed: false, error: err.message });
    }

    // 7. ADD WATERMARK: Image watermark via base64
    try {
      const form = new FormData();
      form.append("file", toBlob(sample1p), "doc.pdf");
      form.append("type", "image");
      form.append("imageBase64", `data:image/png;base64,${samplePng.toString("base64")}`);
      form.append("opacity", "0.5");

      const res = await fetch(`${baseUrl}/pdf/watermark`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.watermarkedPages.length === 1, "Watermarked 1 page");
      results.push({ name: "7. Add Watermark: Image watermark", passed: true });
    } catch (err: any) {
      results.push({ name: "7. Add Watermark: Image watermark", passed: false, error: err.message });
    }

    // 8. CROP PDF: Crop with margins
    try {
      const form = new FormData();
      form.append("file", toBlob(sample3p), "doc.pdf");
      form.append("margins", JSON.stringify({ top: 30, bottom: 30, left: 20, right: 20 }));

      const res = await fetch(`${baseUrl}/pdf/crop`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.croppedPages.length === 3, "Cropped 3 pages");
      assert(!!data.document.id, "Saved to Cloud Vault");
      results.push({ name: "8. Crop PDF: Margins crop across pages", passed: true });
    } catch (err: any) {
      results.push({ name: "8. Crop PDF: Margins crop across pages", passed: false, error: err.message });
    }

    // 9. CROP PDF: Invalid dimensions rejection
    try {
      const form = new FormData();
      form.append("file", toBlob(sample1p), "doc.pdf");
      // Margins exceed page width (500)
      form.append("margins", JSON.stringify({ left: 300, right: 300 }));

      const res = await fetch(`${baseUrl}/pdf/crop`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      assert(res.status === 400, `Expected 400, got ${res.status}`);
      results.push({ name: "9. Crop PDF: Invalid bounds rejected", passed: true });
    } catch (err: any) {
      results.push({ name: "9. Crop PDF: Invalid bounds rejected", passed: false, error: err.message });
    }

    // 10. EDIT PDF: Vector overlays (text, rectangle, highlight, drawing)
    try {
      const form = new FormData();
      form.append("file", toBlob(sample3p), "doc.pdf");
      const overlays = [
        { type: "text", page: 1, x: 100, y: 500, text: "Approved By QA", fontSize: 16, colorHex: "#16A36A" },
        { type: "highlight", page: 1, x: 50, y: 640, width: 250, height: 20, colorHex: "#FFEB3B", opacity: 0.4 },
        { type: "rectangle", page: 2, x: 80, y: 400, width: 120, height: 60, colorHex: "#5425E8", strokeWidth: 2 },
        { type: "drawing", page: 3, points: [{ x: 100, y: 200 }, { x: 150, y: 250 }, { x: 200, y: 220 }], colorHex: "#E5484D" },
      ];
      form.append("overlays", JSON.stringify(overlays));

      const res = await fetch(`${baseUrl}/pdf/edit`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.overlaysApplied === 4, "Applied 4 overlays");
      assert(!!data.document.id, "Saved to Cloud Vault");
      results.push({ name: "10. Edit PDF: High-fidelity vector overlays & shapes", passed: true });
    } catch (err: any) {
      results.push({ name: "10. Edit PDF: High-fidelity vector overlays & shapes", passed: false, error: err.message });
    }

    // 11. PDF FORMS: Inspect form fields
    try {
      const form = new FormData();
      form.append("file", toBlob(sampleForm), "form.pdf");

      const res = await fetch(`${baseUrl}/pdf/forms/inspect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.totalFields >= 4, "Detected at least 4 form fields");
      const fieldNames = data.fields.map((f: any) => f.name);
      assert(fieldNames.includes("full_name"), "Found full_name text field");
      assert(fieldNames.includes("agree_terms"), "Found agree_terms checkbox");
      assert(fieldNames.includes("role_select"), "Found role_select dropdown");
      results.push({ name: "11. PDF Forms: Inspect interactive form fields", passed: true });
    } catch (err: any) {
      results.push({ name: "11. PDF Forms: Inspect interactive form fields", passed: false, error: err.message });
    }

    // 12. PDF FORMS: Fill fields and flatten form
    try {
      const form = new FormData();
      form.append("file", toBlob(sampleForm), "form.pdf");
      form.append("fields", JSON.stringify({
        full_name: "Jane Smith",
        email_address: "jane.smith@vertex.io",
        agree_terms: true,
        role_select: "Manager",
      }));
      form.append("flatten", "true");

      const res = await fetch(`${baseUrl}/pdf/fill-form`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await res.json()) as any;

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      assert(data.fieldsModified >= 3, "Modified form fields");
      assert(data.isFlattened === true, "Form successfully flattened");
      assert(!!data.document.id, "Saved to Cloud Vault");
      results.push({ name: "12. PDF Forms: Fill form fields and flatten", passed: true });
    } catch (err: any) {
      results.push({ name: "12. PDF Forms: Fill form fields and flatten", passed: false, error: err.message });
    }

    // 13. TENANT ISOLATION: User B cannot access or rotate User A's documentId
    try {
      // User A uploads/saves a document first
      const formA = new FormData();
      formA.append("file", toBlob(sample1p), "user_a_doc.pdf");
      formA.append("rotation", "90");

      const resA = await fetch(`${baseUrl}/pdf/rotate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formA,
      });
      const dataA = (await resA.json()) as any;
      const userADocId = dataA.document.id;

      // User B attempts to rotate User A's documentId
      const resB = await fetch(`${baseUrl}/pdf/rotate`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenUserB}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          documentId: userADocId,
          rotation: 180,
        }),
      });

      assert(resB.status === 404, `Expected 404 cross-user block, got ${resB.status}`);
      results.push({ name: "13. Tenant Isolation: Cross-user document edit blocked (404)", passed: true });
    } catch (err: any) {
      results.push({ name: "13. Tenant Isolation: Cross-user document edit blocked (404)", passed: false, error: err.message });
    }

    // 14. ERROR HANDLING: Rejects corrupted binary file
    try {
      const form = new FormData();
      form.append("file", toBlob(Buffer.from([0x00, 0x11, 0x22, 0x33])), "corrupt.pdf");
      form.append("rotation", "90");

      const res = await fetch(`${baseUrl}/pdf/rotate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });

      assert(res.status === 400, `Expected 400, got ${res.status}`);
      results.push({ name: "14. Error Handling: Rejects corrupted binary file", passed: true });
    } catch (err: any) {
      results.push({ name: "14. Error Handling: Rejects corrupted binary file", passed: false, error: err.message });
    }

  } finally {
    await prisma.user.deleteMany({
      where: { email: { in: [testUserEmail, userBEmail] } },
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("\n-------------------------------------------------");
  let passedCount = 0;
  for (const r of results) {
    if (r.passed) {
      passedCount++;
      console.log(`  [PASS] ${r.name}`);
    } else {
      console.error(`  [FAIL] ${r.name}: ${r.error}`);
    }
  }
  console.log("-------------------------------------------------");
  console.log(`Results: ${passedCount}/${results.length} PASSED\n`);

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runPhase4PdfTestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
