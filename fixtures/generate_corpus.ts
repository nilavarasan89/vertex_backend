import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import fs from "fs";
import path from "path";

async function generateTestCorpus() {
  const corpusDir = path.join(__dirname, "compression-corpus");
  if (!fs.existsSync(corpusDir)) {
    fs.mkdirSync(corpusDir, { recursive: true });
  }

  console.log("Generating Compression Test Corpus in:", corpusDir);

  // 1. TEXT-ONLY PDF (Pure Vector, No Images)
  const textDoc = await PDFDocument.create();
  const font = await textDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await textDoc.embedFont(StandardFonts.HelveticaBold);

  for (let p = 1; p <= 3; p++) {
    const page = textDoc.addPage([595.28, 841.89]); // A4
    page.drawText(`VERTEX DOCS ENTERPRISE AGREEMENT — PAGE ${p}`, {
      x: 50,
      y: 780,
      size: 16,
      font: fontBold,
      color: rgb(0.33, 0.15, 0.91),
    });

    for (let i = 0; i < 28; i++) {
      const y = 740 - i * 22;
      page.drawText(
        `Section ${p}.${i + 1}: The Licensee agrees to the standard operational terms and zero-knowledge data retention policies defined in Article 4.7. Confidentiality shall persist across all computational tiers.`,
        {
          x: 50,
          y,
          size: 9.5,
          font,
          color: rgb(0.09, 0.09, 0.17),
        }
      );
    }
  }
  const textBytes = await textDoc.save();
  const textPath = path.join(corpusDir, "text_only.pdf");
  fs.writeFileSync(textPath, textBytes);
  console.log(`Created text_only.pdf (${(textBytes.length / 1024).toFixed(1)} KB)`);

  // Helper to create synthetic high-res image buffers with texture/noise using Sharp
  async function createSyntheticImage(width: number, height: number, type: "scan" | "photo"): Promise<Buffer> {
    if (type === "scan") {
      // Create paper-textured image with simulated text lines at 300 DPI
      const svg = `
        <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
          <rect width="100%" height="100%" fill="#FBFBFA"/>
          <text x="150" y="250" font-family="Arial" font-size="72" font-weight="bold" fill="#111111">CONFIDENTIAL LEGAL DEED</text>
          <text x="150" y="380" font-family="Arial" font-size="38" fill="#333333">DOCUMENT NO: VTX-SCAN-9042-E</text>
          ${Array.from({ length: 35 }).map((_, i) => 
            `<rect x="150" y="${500 + i * 75}" width="${width - 300}" height="14" fill="#222222" opacity="0.85"/>
             <rect x="150" y="${520 + i * 75}" width="${width - 450}" height="10" fill="#444444" opacity="0.75"/>`
          ).join("\n")}
          <circle cx="1800" cy="3000" r="180" fill="#990000" opacity="0.6"/>
          <text x="1680" y="3015" font-family="Arial" font-size="44" font-weight="bold" fill="#FFFFFF">OFFICIAL SEAL</text>
        </svg>
      `;
      return await sharp(Buffer.from(svg))
        .png()
        .toBuffer();
    } else {
      // Photo with gradient, geometric shapes and noise
      const svg = `
        <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" style="stop-color:#4158D0;stop-opacity:1" />
              <stop offset="50%" style="stop-color:#C850C0;stop-opacity:1" />
              <stop offset="100%" style="stop-color:#FFCC70;stop-opacity:1" />
            </linearGradient>
          </defs>
          <rect width="100%" height="100%" fill="url(#grad)"/>
          <circle cx="${width / 3}" cy="${height / 2}" r="${height / 3}" fill="#FFFFFF" opacity="0.4"/>
          <polygon points="${width * 0.6},${height * 0.2} ${width * 0.9},${height * 0.8} ${width * 0.3},${height * 0.8}" fill="#00FFCC" opacity="0.5"/>
          <text x="100" y="${height - 150}" font-family="Arial" font-size="80" font-weight="bold" fill="#FFFFFF">HIGH-RES DIGITAL PHOTO SCENERY</text>
        </svg>
      `;
      // Save as high-quality uncompressed JPEG
      return await sharp(Buffer.from(svg))
        .jpeg({ quality: 98, chromaSubsampling: "4:4:4" })
        .toBuffer();
    }
  }

  // 2. SCANNED 300 DPI PDF (2 Pages of 2479 x 3508 pixels)
  const scannedDoc = await PDFDocument.create();
  for (let p = 1; p <= 2; p++) {
    const imgBuf = await createSyntheticImage(2479, 3508, "scan");
    const embeddedImg = await scannedDoc.embedPng(imgBuf);
    const page = scannedDoc.addPage([595.28, 841.89]);
    page.drawImage(embeddedImg, {
      x: 0,
      y: 0,
      width: 595.28,
      height: 841.89,
    });
  }
  const scannedBytes = await scannedDoc.save();
  const scannedPath = path.join(corpusDir, "scanned_300dpi.pdf");
  fs.writeFileSync(scannedPath, scannedBytes);
  console.log(`Created scanned_300dpi.pdf (${(scannedBytes.length / 1024).toFixed(1)} KB)`);

  // 3. PHOTO-HEAVY PDF (3 Pages of high-res 2000x1500 photographs)
  const photoDoc = await PDFDocument.create();
  for (let p = 1; p <= 3; p++) {
    const photoBuf = await createSyntheticImage(2000, 1500, "photo");
    const embeddedPhoto = await photoDoc.embedJpg(photoBuf);
    const page = photoDoc.addPage([595.28, 841.89]);
    page.drawImage(embeddedPhoto, {
      x: 47.64,
      y: 200,
      width: 500,
      height: 375,
    });
  }
  const photoBytes = await photoDoc.save();
  const photoPath = path.join(corpusDir, "photo_heavy.pdf");
  fs.writeFileSync(photoPath, photoBytes);
  console.log(`Created photo_heavy.pdf (${(photoBytes.length / 1024).toFixed(1)} KB)`);

  // 4. MIXED PDF (Selectable Text, Vector Shapes, and Embedded Image)
  const mixedDoc = await PDFDocument.create();
  const mixedFont = await mixedDoc.embedFont(StandardFonts.Helvetica);
  const mixedFontBold = await mixedDoc.embedFont(StandardFonts.HelveticaBold);
  const mixedImgBuf = await createSyntheticImage(1600, 1000, "photo");
  const embeddedMixedImg = await mixedDoc.embedJpg(mixedImgBuf);

  for (let p = 1; p <= 2; p++) {
    const page = mixedDoc.addPage([595.28, 841.89]);
    page.drawText(`FINANCIAL PORTFOLIO QUARTERLY REVIEW — PAGE ${p}`, {
      x: 50,
      y: 800,
      size: 14,
      font: mixedFontBold,
      color: rgb(0.33, 0.15, 0.91),
    });

    page.drawText(
      `This report illustrates adaptive layout preservation with both vector text streams and high-resolution chart photography. Selectable text and bookmarks must remain intact following compression.`,
      {
        x: 50,
        y: 770,
        size: 10,
        font: mixedFont,
        color: rgb(0.1, 0.1, 0.1),
      }
    );

    // Vector chart lines
    page.drawLine({
      start: { x: 50, y: 750 },
      end: { x: 545, y: 750 },
      thickness: 1.5,
      color: rgb(0.7, 0.7, 0.8),
    });

    // Embedded image in center
    page.drawImage(embeddedMixedImg, {
      x: 72.64,
      y: 350,
      width: 450,
      height: 281.25,
    });

    // Caption and additional text below
    page.drawText("Figure 1.1: Market volatility index and revenue distribution (Photo Source).", {
      x: 72.64,
      y: 330,
      size: 9,
      font: mixedFont,
      color: rgb(0.4, 0.4, 0.5),
    });

    for (let i = 0; i < 8; i++) {
      page.drawText(
        `Audit Note ${i + 1}: The underlying asset risk profile conforms to Basel III capital adequacy guidelines. No unauthorized data leakage detected.`,
        {
          x: 50,
          y: 300 - i * 20,
          size: 9.5,
          font: mixedFont,
          color: rgb(0.15, 0.15, 0.2),
        }
      );
    }
  }

  const mixedBytes = await mixedDoc.save();
  const mixedPath = path.join(corpusDir, "mixed.pdf");
  fs.writeFileSync(mixedPath, mixedBytes);
  console.log(`Created mixed.pdf (${(mixedBytes.length / 1024).toFixed(1)} KB)`);

  console.log("All 4 Test Corpus PDFs successfully generated!");
}

generateTestCorpus().catch(console.error);
