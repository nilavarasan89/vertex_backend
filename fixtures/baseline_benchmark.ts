import fs from "fs";
import path from "path";
import { PdfAdvancedService } from "../src/services/pdf-advanced.service";

interface BenchmarkResult {
  fileName: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  reductionPercentage: number;
  isReduced: boolean;
  reopenable: boolean;
  notes: string;
}

async function runBaselineBenchmark() {
  const corpusDir = path.join(__dirname, "compression-corpus");
  const files = ["text_only.pdf", "scanned_300dpi.pdf", "photo_heavy.pdf", "mixed.pdf"];
  const results: BenchmarkResult[] = [];

  console.log("================================================================================");
  console.log("PHASE A: BASELINE COMPRESSION ENGINE BENCHMARK");
  console.log("Testing existing PdfAdvancedService.compressPdf on standardized test corpus");
  console.log("================================================================================");

  for (const fileName of files) {
    const filePath = path.join(corpusDir, fileName);
    const originalBuffer = fs.readFileSync(filePath);
    const originalSize = originalBuffer.length;

    try {
      const res = await PdfAdvancedService.compressPdf(originalBuffer, "medium");
      
      // Check if output can be reopened
      let reopenable = false;
      try {
        const { PDFDocument } = require("pdf-lib");
        const doc = await PDFDocument.load(res.compressedBuffer);
        reopenable = doc.getPageCount() > 0;
      } catch {
        reopenable = false;
      }

      let notes = "";
      if (!res.isReduced) {
        notes = "FALLBACK TRIGGERED: 0% reduction, returned original bytes";
      } else {
        notes = `Reduced by ${res.reductionPercentage}%`;
      }

      results.push({
        fileName,
        originalSizeBytes: originalSize,
        compressedSizeBytes: res.compressedSizeBytes,
        reductionPercentage: res.reductionPercentage,
        isReduced: res.isReduced,
        reopenable,
        notes,
      });

      console.log(`\nDocument: ${fileName}`);
      console.log(`  Original Size: ${(originalSize / 1024).toFixed(2)} KB (${originalSize} bytes)`);
      console.log(`  Compressed Size: ${(res.compressedSizeBytes / 1024).toFixed(2)} KB (${res.compressedSizeBytes} bytes)`);
      console.log(`  Reduction: ${res.reductionPercentage}%`);
      console.log(`  isReduced: ${res.isReduced}`);
      console.log(`  Reopenable: ${reopenable}`);
      console.log(`  Diagnostics: ${notes}`);
    } catch (err: any) {
      console.error(`Error compressing ${fileName}:`, err.message);
    }
  }

  console.log("\n================================================================================");
  console.log("BASELINE SUMMARY TABLE");
  console.log("================================================================================");
  console.table(results);

  fs.writeFileSync(
    path.join(__dirname, "baseline_benchmark_results.json"),
    JSON.stringify(results, null, 2)
  );
}

runBaselineBenchmark().catch(console.error);
