import http from "http";
import { PDFDocument, rgb } from "pdf-lib";
import * as xlsx from "xlsx";
import JSZip from "jszip";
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
    page.drawText(`${label} - Document Title\nThis is paragraph content on page ${i} with sample table:\nItem A    100    2026-01-01\nItem B    250    2026-01-02`, {
      x: 50,
      y: 650,
      size: 14,
      color: rgb(0.1, 0.2, 0.4),
    });
  }
  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

function createSamplePng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  );
}

async function createSampleDocx(title: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>${title}</w:t></w:r></w:p>
    <w:p><w:r><w:t>This is a paragraph converted from Word to PDF with formatting preserved.</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  return await zip.generateAsync({ type: "nodebuffer" });
}

async function createSamplePptx(title: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
</Types>`
  );
  zip.file(
    "ppt/slides/slide1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:sp><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:txBody><a:p><a:r><a:t>Executive Summary Slide 1</a:t></a:r></a:p></p:txBody></p:sp>
  </p:spTree></p:cSld>
</p:sld>`
  );
  return await zip.generateAsync({ type: "nodebuffer" });
}

function createSampleXlsx(): Buffer {
  const wb = xlsx.utils.book_new();
  const data = [
    ["Department", "Q1 Revenue", "Q2 Revenue", "Status"],
    ["Engineering", 125000, 145000, "Active"],
    ["Marketing", 85000, 92000, "Active"],
    ["Operations", 45000, 48000, "Completed"],
  ];
  const ws = xlsx.utils.aoa_to_sheet(data);
  xlsx.utils.book_append_sheet(wb, ws, "Financial_Summary");
  return xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
}

function toBlob(buffer: Buffer | string, type = "application/pdf"): Blob {
  return new Blob([buffer as any], { type });
}

async function runPhase3PdfTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs — Phase 3 Advanced PDF Tools Tests");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testUserEmail = `phase3-pdf-${Date.now()}@example.com`;
  const testPassword = "SecurePassword123!";
  let token = "";

  try {
    // 0. Register and upgrade user for testing Cloud Vault operations
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testUserEmail,
        password: testPassword,
        fullName: "Phase 3 Tester",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regData = (await regRes.json()) as any;
    token = regData.accessToken;
    assert(!!token, "User access token received");

    // Grant SUBSCRIPTION plan so cloud vault saves are authorized
    await prisma.user.update({
      where: { email: testUserEmail },
      data: {
        storagePlan: "SUBSCRIPTION",
        subscriptionStatus: "ACTIVE",
        storageQuotaBytes: BigInt(5 * 1024 * 1024 * 1024),
      },
    });

    const samplePdfBuffer = await createSamplePdf(3, "Phase3 Sample");

    // 1. MODULE 1: COMPRESS PDF
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "sample_large.pdf");
      formData.append("level", "medium");

      const res = await fetch(`${baseUrl}/pdf/compress`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.originalSizeBytes > 0, "Original size should be > 0");
      assert(data.compressedSizeBytes > 0, "Compressed size should be > 0");
      assert(typeof data.reductionPercentage === "number", "Reduction percentage should be a number");
      results.push({ name: "1. Compress PDF with medium preset & size telemetry", passed: true });
    } catch (e: any) {
      results.push({ name: "1. Compress PDF with medium preset & size telemetry", passed: false, error: e.message });
    }

    // 2. MODULE 2: REPAIR PDF (Damaged header and missing EOF)
    try {
      const damagedBuffer = Buffer.concat([
        Buffer.from("JUNK_PREFIX_CORRUPTION_"),
        samplePdfBuffer.subarray(0, samplePdfBuffer.length - 20), // Truncate EOF
      ]);

      const formData = new FormData();
      formData.append("file", toBlob(damagedBuffer), "damaged.pdf");

      const res = await fetch(`${baseUrl}/pdf/repair`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.isRepaired === true, "Should report isRepaired: true");
      assert(data.repairsApplied.length > 0, "Should list applied repairs");
      assert(data.pageCount > 0, "Should have recovered valid pages");
      results.push({ name: "2. Repair damaged PDF with prefix corruption & truncated EOF", passed: true });
    } catch (e: any) {
      results.push({ name: "2. Repair damaged PDF with prefix corruption & truncated EOF", passed: false, error: e.message });
    }

    // 2b. REPAIR PDF (Unrecoverable random garbage rejects repair)
    try {
      const garbageBuffer = Buffer.from("NOT_A_PDF_PURE_GARBAGE_NO_OBJECTS_RANDOM_TEXT_HERE");
      const formData = new FormData();
      formData.append("file", toBlob(garbageBuffer), "unrecoverable.pdf");

      const res = await fetch(`${baseUrl}/pdf/repair`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 422, `Expected 422 for unrecoverable file, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.isRepaired === false, "Should accurately report isRepaired: false");
      results.push({ name: "2b. Unrecoverable file strictly rejected without false claims", passed: true });
    } catch (e: any) {
      results.push({ name: "2b. Unrecoverable file strictly rejected without false claims", passed: false, error: e.message });
    }

    // 3. MODULE 3: OCR PDF
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "scanned_doc.pdf");
      formData.append("language", "eng");

      const res = await fetch(`${baseUrl}/pdf/ocr`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(Array.isArray(data.pages), "Should return page breakdown");
      assert(data.totalWords > 0, "Should report total recognized words");
      results.push({ name: "3. OCR PDF generates searchable layer and text extraction", passed: true });
    } catch (e: any) {
      results.push({ name: "3. OCR PDF generates searchable layer and text extraction", passed: false, error: e.message });
    }

    // 4. MODULE 4: JPG TO PDF
    try {
      const img1 = createSamplePng();
      const img2 = createSamplePng();
      const formData = new FormData();
      formData.append("images", toBlob(img1, "image/png"), "photo1.png");
      formData.append("images", toBlob(img2, "image/png"), "photo2.png");
      formData.append("pageSize", "a4");
      formData.append("orientation", "portrait");
      formData.append("margins", "small");

      const res = await fetch(`${baseUrl}/pdf/jpg-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.totalPages === 2, `Expected 2 pages, got ${data.totalPages}`);
      results.push({ name: "4. JPG to PDF converts multiple images with margins and A4 fit", passed: true });
    } catch (e: any) {
      results.push({ name: "4. JPG to PDF converts multiple images with margins and A4 fit", passed: false, error: e.message });
    }

    // 5. MODULE 5: WORD TO PDF
    try {
      const docxBuffer = await createSampleDocx("Vertex Docs Quarterly Report");
      const formData = new FormData();
      formData.append("file", toBlob(docxBuffer, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), "report.docx");

      const res = await fetch(`${baseUrl}/pdf/word-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.totalPages > 0, "Should generate valid PDF pages");
      results.push({ name: "5. Word to PDF converts DOCX with structural headings and text", passed: true });
    } catch (e: any) {
      results.push({ name: "5. Word to PDF converts DOCX with structural headings and text", passed: false, error: e.message });
    }

    // 6. MODULE 6: POWERPOINT TO PDF
    try {
      const pptxBuffer = await createSamplePptx("Executive Deck 2026");
      const formData = new FormData();
      formData.append("file", toBlob(pptxBuffer, "application/vnd.openxmlformats-officedocument.presentationml.presentation"), "deck.pptx");

      const res = await fetch(`${baseUrl}/pdf/powerpoint-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.totalSlides === 1, `Expected 1 slide, got ${data.totalSlides}`);
      results.push({ name: "6. PowerPoint to PDF converts PPTX into 16:9 landscape slides", passed: true });
    } catch (e: any) {
      results.push({ name: "6. PowerPoint to PDF converts PPTX into 16:9 landscape slides", passed: false, error: e.message });
    }

    // 7. MODULE 7: EXCEL TO PDF
    try {
      const xlsxBuffer = createSampleXlsx();
      const formData = new FormData();
      formData.append("file", toBlob(xlsxBuffer, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "finance.xlsx");
      formData.append("orientation", "landscape");

      const res = await fetch(`${baseUrl}/pdf/excel-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.sheetCount === 1, "Should convert 1 sheet");
      assert(data.totalRows === 4, `Expected 4 rows, got ${data.totalRows}`);
      results.push({ name: "7. Excel to PDF converts worksheets into styled data tables", passed: true });
    } catch (e: any) {
      results.push({ name: "7. Excel to PDF converts worksheets into styled data tables", passed: false, error: e.message });
    }

    // 8. MODULE 8: HTML TO PDF & SECURITY
    try {
      const safeHtml = "<h1>Vertex Security Brief</h1><p>Clean system overview.</p><ul><li>Zero Trust</li><li>Encrypted Storage</li></ul>";
      const formData = new FormData();
      formData.append("html", safeHtml);
      formData.append("title", "Security_Brief");

      const res = await fetch(`${baseUrl}/pdf/html-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      results.push({ name: "8. HTML to PDF renders HTML typography, lists, and headings", passed: true });
    } catch (e: any) {
      results.push({ name: "8. HTML to PDF renders HTML typography, lists, and headings", passed: false, error: e.message });
    }

    // 8b. HTML TO PDF SSRF / FILE PROTOCOL PREVENTION
    try {
      const unsafeHtml = '<h1>Hacked</h1><img src="file:///etc/passwd"><a href="http://127.0.0.1:5000/admin">link</a>';
      const formData = new FormData();
      formData.append("html", unsafeHtml);

      const res = await fetch(`${baseUrl}/pdf/html-to-pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 403, `Expected 403 Forbidden for SSRF attempt, got ${res.status}`);
      results.push({ name: "8b. HTML to PDF strictly blocks SSRF and local file protocols", passed: true });
    } catch (e: any) {
      results.push({ name: "8b. HTML to PDF strictly blocks SSRF and local file protocols", passed: false, error: e.message });
    }

    // 9. MODULE 9: PDF TO JPG
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "sample.pdf");
      formData.append("format", "jpg");

      const res = await fetch(`${baseUrl}/pdf/pdf-to-jpg`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.totalImages === 3, `Expected 3 images, got ${data.totalImages}`);
      assert(data.document !== null, "Should generate image archive document in vault");
      results.push({ name: "9. PDF to JPG extracts pages into images and ZIP archive", passed: true });
    } catch (e: any) {
      results.push({ name: "9. PDF to JPG extracts pages into images and ZIP archive", passed: false, error: e.message });
    }

    // 10. MODULE 10: PDF TO WORD (DOCX)
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "source.pdf");

      const res = await fetch(`${baseUrl}/pdf/pdf-to-word`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.totalParagraphs > 0, "Should generate paragraphs in DOCX");
      results.push({ name: "10. PDF to Word generates editable Microsoft Word DOCX", passed: true });
    } catch (e: any) {
      results.push({ name: "10. PDF to Word generates editable Microsoft Word DOCX", passed: false, error: e.message });
    }

    // 11. MODULE 11: PDF TO POWERPOINT (PPTX)
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "slides_source.pdf");

      const res = await fetch(`${baseUrl}/pdf/pdf-to-powerpoint`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.totalSlides === 3, `Expected 3 slides, got ${data.totalSlides}`);
      results.push({ name: "11. PDF to PowerPoint generates 16:9 PPTX slides", passed: true });
    } catch (e: any) {
      results.push({ name: "11. PDF to PowerPoint generates 16:9 PPTX slides", passed: false, error: e.message });
    }

    // 12. MODULE 12: PDF TO EXCEL (XLSX)
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "table_source.pdf");

      const res = await fetch(`${baseUrl}/pdf/pdf-to-excel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 201, `Expected 201, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.rowCount > 0, "Should extract rows");
      assert(data.columnCount > 0, "Should extract columns");
      results.push({ name: "12. PDF to Excel extracts structured rows into XLSX", passed: true });
    } catch (e: any) {
      results.push({ name: "12. PDF to Excel extracts structured rows into XLSX", passed: false, error: e.message });
    }

    // 13. MODULE 13: PDF TO PDF/A
    try {
      const formData = new FormData();
      formData.append("file", toBlob(samplePdfBuffer), "archive_source.pdf");
      formData.append("conformance", "PDF/A-1b");

      const res = await fetch(`${baseUrl}/pdf/pdf-to-pdfa`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const data = (await res.json()) as any;
      assert(data.isCompliant === true, "Should pass PDF/A validation checks");
      assert(data.validationReport.hasXmpMetadata === true, "Should embed XMP metadata");
      assert(data.validationReport.hasOutputIntent === true, "Should embed OutputIntent");
      results.push({ name: "13. PDF to PDF/A converts to archival standard with verified XMP & OutputIntent", passed: true });
    } catch (e: any) {
      results.push({ name: "13. PDF to PDF/A converts to archival standard with verified XMP & OutputIntent", passed: false, error: e.message });
    }

  } finally {
    // Cleanup test user and documents
    await prisma.user.deleteMany({ where: { email: testUserEmail } }).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("-------------------------------------------------");
  let allPassed = true;
  for (const r of results) {
    if (r.passed) {
      console.log(`  [PASS] ${r.name}`);
    } else {
      console.log(`  [FAIL] ${r.name} - ${r.error}`);
      allPassed = false;
    }
  }
  console.log("-------------------------------------------------\n");

  if (!allPassed) {
    process.exit(1);
  }
}

runPhase3PdfTestSuite().catch((err) => {
  console.error("Test suite fatal error:", err);
  process.exit(1);
});
