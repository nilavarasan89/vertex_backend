import fs from "fs";
import path from "path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

async function generateLetterDoc() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  // US Letter Page Dimensions: 8.5 x 11 inches = 612 x 792 pt
  const page = doc.addPage([612, 792]);
  const { width, height } = page.getSize();

  // Title
  page.drawText("Quarterly Executive Review — US Letter Specification", {
    x: 54,
    y: height - 54,
    size: 20,
    font: boldFont,
    color: rgb(0.09, 0.09, 0.17),
  });

  // Subheading
  page.drawText("Strategic Alignment & Enterprise PDF Conversion Performance", {
    x: 54,
    y: height - 85,
    size: 13,
    font: boldFont,
    color: rgb(0.33, 0.15, 0.91),
  });

  // Paragraph 1
  const p1 = "This official document certifies compliance with standard US Letter dimensions (612 x 792 points). " +
    "The layout maintains strict 0.75-inch (54 pt) side margins and 12-point leading across running prose blocks. " +
    "Vertex Docs Mobile reconstructs this geometry into word-processing flowable paragraphs and layout-preserving sections.";
  page.drawText(p1, {
    x: 54,
    y: height - 120,
    size: 10,
    font,
    color: rgb(0.15, 0.15, 0.25),
    maxWidth: 504,
    lineHeight: 14,
  });

  // Table on Letter Page
  const startY = height - 200;
  page.drawText("Fiscal Performance Summary (USD)", {
    x: 54,
    y: startY + 15,
    size: 12,
    font: boldFont,
    color: rgb(0.09, 0.09, 0.17),
  });

  const headers = ["Metric", "Q1 Actual", "Q2 Budget", "Variance", "Status"];
  const rows = [
    ["Enterprise Subscriptions", "$145,200", "$130,000", "+11.7%", "Exceeded"],
    ["Document Transformations", "1,840,500", "1,500,000", "+22.7%", "Exceeded"],
    ["Mean Latency (ms)", "320 ms", "400 ms", "-20.0%", "Optimal"],
    ["Availability SLA", "99.98%", "99.90%", "+0.08%", "Optimal"],
  ];

  const colWidths = [150, 85, 85, 85, 95];

  // Draw Header Row
  let currentY = startY - 10;
  let currentX = 54;
  for (let c = 0; c < headers.length; c++) {
    page.drawText(headers[c], {
      x: currentX,
      y: currentY,
      size: 9,
      font: boldFont,
      color: rgb(0.09, 0.09, 0.17),
    });
    currentX += colWidths[c];
  }

  // Draw Data Rows
  for (const row of rows) {
    currentY -= 20;
    currentX = 54;
    for (let c = 0; c < row.length; c++) {
      page.drawText(row[c], {
        x: currentX,
        y: currentY,
        size: 9,
        font,
        color: rgb(0.2, 0.2, 0.3),
      });
      currentX += colWidths[c];
    }
  }

  const pdfBytes = await doc.save();
  const corpusPath = path.join(__dirname, "compression-corpus/letter_doc.pdf");
  const mobilePath = path.join(__dirname, "../../mobile/test_pdfs/letter_doc.pdf");

  fs.writeFileSync(corpusPath, Buffer.from(pdfBytes));
  if (fs.existsSync(path.dirname(mobilePath))) {
    fs.writeFileSync(mobilePath, Buffer.from(pdfBytes));
  }

  console.log(`Successfully generated letter_doc.pdf (${pdfBytes.length} bytes, 612 x 792 pt)`);
}

generateLetterDoc().catch(console.error);
