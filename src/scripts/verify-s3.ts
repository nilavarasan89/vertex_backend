import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

import { S3Service } from "../services/s3.service";
import { env } from "../config/environment";

async function runS3Verification() {
  console.log("\n=======================================================");
  console.log("   Vertex Docs Mobile — AWS S3 Connectivity Verification");
  console.log("=======================================================\n");

  const region = env.AWS_REGION || "ap-south-1";
  const driver = env.STORAGE_DRIVER || "local";
  const bucket = env.AWS_S3_BUCKET || "";
  const hasAccessKey = Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_ACCESS_KEY_ID.trim().length > 0);
  const hasSecretKey = Boolean(env.AWS_SECRET_ACCESS_KEY && env.AWS_SECRET_ACCESS_KEY.trim().length > 0);

  // Mask bucket name for logging (e.g., "my-bucket" -> "my-***")
  const maskedBucket = bucket.length > 4 ? `${bucket.substring(0, 3)}***` : (bucket || "[not set]");

  console.log(`  Driver Selected  : ${driver.toUpperCase()}`);
  console.log(`  Target Region    : ${region} (Mumbai)`);
  console.log(`  Target Bucket    : ${maskedBucket}`);
  console.log(`  AWS Access Key   : ${hasAccessKey ? "[CONFIGURED (Masked)]" : "[MISSING]"}`);
  console.log(`  AWS Secret Key   : ${hasSecretKey ? "[CONFIGURED (Masked)]" : "[MISSING]"}\n`);

  if (!S3Service.isConfigured()) {
    console.log("  [STATUS: PENDING CREDENTIALS]");
    console.log("  -----------------------------------------------------");
    console.log("  To connect your private AWS S3 bucket:");
    console.log("  1. Open: C:\\Users\\aswin\\AndroidStudioProjects\\vertex-docs-backend\\.env");
    console.log("  2. Set your credentials:");
    console.log("     STORAGE_DRIVER=s3");
    console.log("     AWS_REGION=ap-south-1");
    console.log("     AWS_S3_BUCKET=your-actual-bucket-name");
    console.log("     AWS_ACCESS_KEY_ID=your-actual-access-key-id");
    console.log("     AWS_SECRET_ACCESS_KEY=your-actual-secret-access-key");
    console.log("  3. Run: npm run verify:s3");
    console.log("  -----------------------------------------------------");
    console.log("  [FALLBACK] Local storage driver remains active and ready.");
    console.log("=======================================================\n");
    return;
  }

  console.log("  Testing active AWS S3 operations...\n");

  const result = await S3Service.testS3ConnectionAndOperations();

  console.log(`  1. Private Upload (AES-256)   : ${result.operations.upload ? "[PASS] Object encrypted and uploaded" : "[FAIL]"}`);
  console.log(`  2. Existence & Metadata Check : ${result.operations.head ? "[PASS] HeadObject verified" : "[FAIL]"}`);
  console.log(`  3. Secure Download & Integrity: ${result.operations.download ? "[PASS] SHA-256 verified identical" : "[FAIL]"}`);
  console.log(`  4. Presigned Download URL     : ${result.operations.presignedUrl ? "[PASS] Short-lived HTTPS URL created" : "[FAIL]"}`);
  console.log(`  5. Permanent Deletion         : ${result.operations.delete ? "[PASS] Object safely removed" : "[FAIL]"}`);

  console.log("\n-------------------------------------------------------");
  if (result.success) {
    console.log("  >>> AWS S3 INTEGRATION ACTIVE & FULLY OPERATIONAL <<<");
    console.log(`  Bucket: ${maskedBucket} in ${region} is ready for private document storage.`);
  } else {
    console.log("  >>> AWS S3 TEST FAILED <<<");
    console.log(`  Error: ${result.error || result.message}`);
    console.log("  Tip: Verify your IAM user has s3:PutObject, s3:GetObject, s3:DeleteObject permissions on the bucket.");
  }
  console.log("=======================================================\n");
}

runS3Verification().catch((err) => {
  console.error("Verification script encountered an unexpected error:", err.message);
  process.exit(1);
});
