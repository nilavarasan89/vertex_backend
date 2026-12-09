import fs from "fs";
import path from "path";
import { PDFDocument } from "pdf-lib";
import { PdfAdvancedService } from "../src/services/pdf-advanced.service";

async function verifyCompressionEngine() {
  const corpusDir = path.join(__dirname, "compression-corpus");
  const files = [
    { name: "text_only.pdf", expectedType: "text_only" },
    { name: "scanned_300dpi.pdf", expectedType: "scanned" },
    { name: "photo_heavy.pdf", expectedType: "photo_heavy" },
    { name: "mixed.pdf", expectedType: "mixed" },
  ];

  console.log("================================================================================");
  console.log("PHASE B: COMPRESSION ENGINE VERIFICATION & BENCHMARK");
  console.log("Testing content-aware adaptive compression on the standardized test corpus");
  console.log("================================================================================\n");

  const results: any[] = [];

  for (const item of files) {
    const inputPath = path.join(corpusDir, item.name);
    const originalBuffer = fs.readFileSync(inputPath);
    const originalDoc = await PDFDocument.load(originalBuffer);
    const origPageCount = originalDoc.getPageCount();

    // Test with default "balanced" profile
    const result = await PdfAdvancedService.compressPdf(originalBuffer, "balanced");

    // Output Verification
    let canReopen = false;
    let pageCountMatch = false;
    let textPreserved = true;

    try {
      const reloadedDoc = await PDFDocument.load(result.compressedBuffer);
      canReopen = true;
      pageCountMatch = reloadedDoc.getPageCount() === origPageCount;
    } catch {
      canReopen = false;
    }

    // Check text preservation for text_only and mixed
    if (item.name === "text_only.pdf" || item.name === "mixed.pdf") {
      try {
        const textOrig = await PdfAdvancedService.extractPdfText(originalBuffer);
        const textComp = await PdfAdvancedService.extractPdfText(result.compressedBuffer);
        textPreserved = textComp.text.length >= textOrig.text.length * 0.95;
      } catch {
        textPreserved = false;
      }
    }

    const testPassed =
      canReopen &&
      pageCountMatch &&
      textPreserved &&
      result.compressedSizeBytes <= result.originalSizeBytes &&
      (item.name === "photo_heavy.pdf" ? result.reductionPercentage >= 40.0 : true) &&
      (item.name === "scanned_300dpi.pdf" ? result.reductionPercentage >= 40.0 : true);

    results.push({
      file: item.name,
      documentType: result.documentType,
      origSizeKB: (result.originalSizeBytes / 1024).toFixed(1),
      compSizeKB: (result.compressedSizeBytes / 1024).toFixed(1),
      reductionPct: `${result.reductionPercentage}%`,
      isReduced: result.isReduced,
      imagesOptimized: `${result.imagesOptimizedCount} / ${result.totalImagesCount}`,
      reopenable: canReopen,
      textPreserved,
      status: testPassed ? "PASS" : "FAIL",
    });

    console.log(`Document: ${item.name}`);
    console.log(`  Classification: ${result.documentType}`);
    console.log(`  Original Size: ${(result.originalSizeBytes / 1024).toFixed(1)} KB`);
    console.log(`  Compressed Size: ${(result.compressedSizeBytes / 1024).toFixed(1)} KB`);
    console.log(`  Reduction: ${result.reductionPercentage}% (isReduced: ${result.isReduced})`);
    console.log(`  Images Optimized: ${result.imagesOptimizedCount} / ${result.totalImagesCount}`);
    console.log(`  Validation: Reopenable=${canReopen}, PageCountMatch=${pageCountMatch}, TextPreserved=${textPreserved}`);
    console.log(`  Status: ${testPassed ? "PASS" : "FAIL"}\n`);

    // Also write out the compressed file so it can be physically inspected
    const outPath = path.join(corpusDir, `compressed_${item.name}`);
    fs.writeFileSync(outPath, result.compressedBuffer);
  }

  console.log("================================================================================");
  console.log("PHASE B VERIFICATION SUMMARY TABLE");
  console.log("================================================================================");
  console.table(results);

  // Write verification report artifact data
  fs.writeFileSync(
    path.join(__dirname, "compression_verification_results.json"),
    JSON.stringify(results, null, 2)
  );

  const allPassed = results.every((r) => r.status === "PASS");
  if (!allPassed) {
    throw new Error("One or more compression verification tests failed!");
  }
}

verifyCompressionEngine().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
