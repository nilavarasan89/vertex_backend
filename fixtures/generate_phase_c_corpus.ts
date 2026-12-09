import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import fs from "fs";
import path from "path";

async function generatePhaseCCorpus() {
  const corpusDir = path.join(__dirname, "compression-corpus");
  console.log("Generating Additional Phase C Test Corpus in:", corpusDir);

  // 1. TWO-COLUMN PDF (Academic Paper Layout)
  const twoColDoc = await PDFDocument.create();
  const font = await twoColDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await twoColDoc.embedFont(StandardFonts.HelveticaBold);

  const page1 = twoColDoc.addPage([595.28, 841.89]);
  // Banner Headline spanning full width
  page1.drawText("DEEP GEOMETRIC LAYOUT ANALYSIS AND XY-CUT PARSING", {
    x: 50,
    y: 790,
    size: 15,
    font: fontBold,
    color: rgb(0.33, 0.15, 0.91),
  });

  page1.drawText("Aswin & Vertex Docs Engineering Research Division", {
    x: 50,
    y: 770,
    size: 10,
    font,
    color: rgb(0.3, 0.3, 0.4),
  });

  // Column 1 (x: 50 to 260)
  page1.drawText("1. INTRODUCTION & METHODOLOGY", {
    x: 50,
    y: 730,
    size: 11,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.1),
  });

  for (let i = 0; i < 15; i++) {
    page1.drawText(`Col 1 Line ${i + 1}: Bounding box topological parsing.`, {
      x: 50,
      y: 710 - i * 18,
      size: 8.5,
      font,
      color: rgb(0.15, 0.15, 0.15),
    });
  }

  // Column 2 (x: 310 to 520)
  page1.drawText("2. RECURSIVE XY-CUT RESULTS", {
    x: 310,
    y: 730,
    size: 11,
    font: fontBold,
    color: rgb(0.1, 0.1, 0.1),
  });

  for (let i = 0; i < 15; i++) {
    page1.drawText(`Col 2 Line ${i + 1}: Whitespace gutter histogram parsing.`, {
      x: 310,
      y: 710 - i * 18,
      size: 8.5,
      font,
      color: rgb(0.15, 0.15, 0.15),
    });
  }

  const twoColBytes = await twoColDoc.save();
  fs.writeFileSync(path.join(corpusDir, "two_column.pdf"), twoColBytes);
  console.log("Created two_column.pdf");

  // 2. TABLE-HEAVY PDF (Financial Statement)
  const tableDoc = await PDFDocument.create();
  const tFont = await tableDoc.embedFont(StandardFonts.Helvetica);
  const tFontBold = await tableDoc.embedFont(StandardFonts.HelveticaBold);

  const tPage = tableDoc.addPage([595.28, 841.89]);
  tPage.drawText("ANNUAL CONSOLIDATED FINANCIAL REPORT", {
    x: 50,
    y: 800,
    size: 16,
    font: tFontBold,
    color: rgb(0.33, 0.15, 0.91),
  });

  // Header Row
  tPage.drawText("Fiscal Period        Total Revenue        Operating Income     Net Margin", {
    x: 50,
    y: 760,
    size: 11,
    font: tFontBold,
    color: rgb(0.09, 0.09, 0.17),
  });

  // Table Data Rows
  const tableRows = [
    "Q1 2025              $12,450,000          $3,890,000           31.2%",
    "Q2 2025              $14,820,000          $4,650,000           31.4%",
    "Q3 2025              $16,100,000          $5,120,000           31.8%",
    "Q4 2025              $18,900,000          $6,200,000           32.8%",
    "Q1 2026              $21,400,000          $7,150,000           33.4%",
    "Q2 2026              $24,800,000          $8,400,000           33.9%",
  ];

  for (let i = 0; i < tableRows.length; i++) {
    tPage.drawText(tableRows[i], {
      x: 50,
      y: 735 - i * 22,
      size: 10,
      font: tFont,
      color: rgb(0.15, 0.15, 0.2),
    });
  }

  const tableBytes = await tableDoc.save();
  fs.writeFileSync(path.join(corpusDir, "table_heavy.pdf"), tableBytes);
  console.log("Created table_heavy.pdf");

  // 3. LANDSCAPE PDF (Slide Deck 841.89 x 595.28)
  const landscapeDoc = await PDFDocument.create();
  const lPage = landscapeDoc.addPage([841.89, 595.28]); // A4 Landscape
  lPage.drawText("PRODUCT ROADMAP & QUARTERLY MILESTONES (LANDSCAPE)", {
    x: 60,
    y: 530,
    size: 20,
    font: fontBold,
    color: rgb(0.33, 0.15, 0.91),
  });

  lPage.drawText("Widescreen slide representation preserving horizontal coordinates across wide boundaries.", {
    x: 60,
    y: 500,
    size: 12,
    font,
    color: rgb(0.2, 0.2, 0.3),
  });

  for (let i = 0; i < 6; i++) {
    lPage.drawText(`Phase ${i + 1}: Architecture specification, unit testing, and verification benchmark on device.`, {
      x: 60,
      y: 450 - i * 35,
      size: 11,
      font,
      color: rgb(0.1, 0.1, 0.1),
    });
  }

  const landscapeBytes = await landscapeDoc.save();
  fs.writeFileSync(path.join(corpusDir, "landscape.pdf"), landscapeBytes);
  console.log("Created landscape.pdf");

  // 4. MULTI-FONT PDF (Times, Courier, Helvetica with Bold & Italic)
  const multiFontDoc = await PDFDocument.create();
  const timesFont = await multiFontDoc.embedFont(StandardFonts.TimesRoman);
  const timesBold = await multiFontDoc.embedFont(StandardFonts.TimesRomanBold);
  const courierFont = await multiFontDoc.embedFont(StandardFonts.Courier);
  const courierBold = await multiFontDoc.embedFont(StandardFonts.CourierBold);

  const mfPage = multiFontDoc.addPage([595.28, 841.89]);
  mfPage.drawText("Multi-Font & Typography Validation Document", {
    x: 50,
    y: 790,
    size: 18,
    font: timesBold,
    color: rgb(0.1, 0.1, 0.5),
  });

  mfPage.drawText("This paragraph is rendered using standard Times-Roman serif typography.", {
    x: 50,
    y: 750,
    size: 11,
    font: timesFont,
    color: rgb(0.1, 0.1, 0.1),
  });

  mfPage.drawText("const vertexDocsIR = { schemaVersion: '1.0.0', valid: true };", {
    x: 50,
    y: 700,
    size: 10,
    font: courierBold,
    color: rgb(0.2, 0.5, 0.2),
  });

  mfPage.drawText("function executeLayoutExtraction(buffer: Buffer): DocumentIR { ... }", {
    x: 50,
    y: 680,
    size: 10,
    font: courierFont,
    color: rgb(0.2, 0.2, 0.2),
  });

  const mfBytes = await multiFontDoc.save();
  fs.writeFileSync(path.join(corpusDir, "multi_font.pdf"), mfBytes);
  console.log("Created multi_font.pdf");

  console.log("All 8 Corpus documents ready!");
}

generatePhaseCCorpus().catch(console.error);
