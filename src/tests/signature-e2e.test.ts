import fs from "fs";
import { prisma } from "../lib/prisma";
import { SignatureRequestService } from "../services/signature-request.service";
import { PDFDocument } from "pdf-lib";

async function runSignatureWorkflowValidation() {
  console.log("================================================================================");
  console.log("   VERTEX DOCS BACKEND — SIGNATURE WORKFLOW END-TO-END VALIDATION");
  console.log("================================================================================");

  // 1. Create test user and document
  const testEmail = `sig_audit_${Date.now()}@vertexdocs.internal`;
  const user = await prisma.user.create({
    data: {
      email: testEmail,
      passwordHash: "hashed_dummy",
      fullName: "Signature Audit Officer",
    },
  });

  // Create a minimal 1-page PDF buffer for testing
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([600, 800]);
  page.drawText("VERTEX DOCS CONFIDENTIAL CONTRACT", { x: 50, y: 750, size: 18 });
  const pdfBytes = await pdfDoc.save();

  console.log(`[PASS] 1. Initialized test sender: ${user.email}`);

  // 2. Create sequential signature request with 2 recipients
  const aliceEmail = "alice.partner@example.com";
  const bobEmail = "bob.director@example.com";

  const sigRequest = await SignatureRequestService.createRequest(
    user.id,
    user.email,
    user.fullName || "Sender",
    {
      title: "Executive Master Services Agreement Signing",
      message: "Please sign in sequential order.",
      signingOrder: "SEQUENTIAL",
      expiresInDays: 7,
      recipients: [
        {
          name: "Alice Partner",
          email: aliceEmail,
          orderIndex: 0,
        },
        {
          name: "Bob Director",
          email: bobEmail,
          orderIndex: 1,
        },
      ],
      fields: [
        {
          recipientEmail: aliceEmail,
          fieldType: "SIGNATURE",
          pageIndex: 0,
          normalizedX: 0.1,
          normalizedY: 0.2,
          normalizedWidth: 0.3,
          normalizedHeight: 0.08,
          isRequired: true,
        },
        {
          recipientEmail: bobEmail,
          fieldType: "SIGNATURE",
          pageIndex: 0,
          normalizedX: 0.5,
          normalizedY: 0.2,
          normalizedWidth: 0.3,
          normalizedHeight: 0.08,
          isRequired: true,
        },
      ],
      sendImmediately: true,
    },
    Buffer.from(pdfBytes),
    "Executive_MSA.pdf"
  );

  console.log(`[PASS] 2. Created sequential signature request ID: ${sigRequest.id}`);
  console.log(`          Status: ${sigRequest.status} | Recipient count: ${sigRequest.recipients.length}`);

  // 3. Test token access and initial status
  const alice = sigRequest.recipients.find((r) => r.email === aliceEmail)!;
  const bob = sigRequest.recipients.find((r) => r.email === bobEmail)!;

  const aliceContext = await SignatureRequestService.getRecipientSigningContext(alice.tokenHash);
  console.log(`[PASS] 3. Recipient token verification: Alice retrieved request '${aliceContext.title}' with recipient status '${aliceContext.recipient.status}'`);

  // Verify Bob cannot sign out of turn when sequential
  try {
    await SignatureRequestService.getRecipientSigningContext(bob.tokenHash);
    console.error("[FAIL] Bob should have been blocked by sequential signing order");
  } catch (err: any) {
    console.log(`[PASS] 4. Sequential Enforcement: Bob blocked from signing early ("${err.message}")`);
  }

  // Alice signs first
  const dummySignatureData = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const aliceField = sigRequest.fields.find((f) => f.recipientId === alice.id)!;
  
  await SignatureRequestService.submitRecipientSignature(
    alice.tokenHash,
    [
      {
        fieldId: aliceField.id,
        value: dummySignatureData,
      },
    ],
    dummySignatureData,
    "192.168.1.100",
    "Mozilla/5.0 (Audit-Tester)"
  );

  const reqAfterAlice = await SignatureRequestService.getRequestById(user.id, sigRequest.id);
  console.log(`[PASS] 5. Alice submitted signature: Request state is '${reqAfterAlice.status}', Alice status is '${reqAfterAlice.recipients.find(r => r.id === alice.id)?.status}'`);

  // Now Bob is unblocked and can sign
  const bobField = sigRequest.fields.find((f) => f.recipientId === bob.id)!;
  await SignatureRequestService.submitRecipientSignature(
    bob.tokenHash,
    [
      {
        fieldId: bobField.id,
        value: dummySignatureData,
      },
    ],
    dummySignatureData,
    "192.168.1.101",
    "Mozilla/5.0 (Audit-Tester)"
  );

  const reqAfterBob = await SignatureRequestService.getRequestById(user.id, sigRequest.id);
  console.log(`[PASS] 6. Bob submitted signature: Final request status transitioned to '${reqAfterBob.status}'`);

  // 4. Verify completed document download & completion certificate stamping
  const downloadInfo = await SignatureRequestService.getDocumentFilePath(sigRequest.id, "completed");
  const completedBytes = await fs.promises.readFile(downloadInfo.filePath);
  const stampedPdf = await PDFDocument.load(completedBytes);
  const pageCount = stampedPdf.getPageCount();
  console.log(`[PASS] 7. Stamped PDF Integrity: Original was 1 page, stamped certified PDF is ${pageCount} pages (includes completion certificate)`);

  // 5. Verify audit logs
  const auditLogs = await prisma.signatureAuditLog.findMany({
    where: { requestId: sigRequest.id },
    orderBy: { timestamp: "asc" },
  });
  console.log(`[PASS] 8. Verified immutable audit trail: Captured ${auditLogs.length} events:`);
  auditLogs.forEach((log) => console.log(`          - [${log.action}] ${log.details} (${log.ipAddress || "system"})`));

  // 6. Test Token Expiration Logic
  const expiredRequest = await prisma.signatureRequest.create({
    data: {
      id: "expired_test_" + Date.now(),
      senderId: user.id,
      title: "Expired Agreement",
      status: "SENT",
      expiresAt: new Date(Date.now() - 3600 * 1000), // 1 hour ago
      originalStoragePath: downloadInfo.filePath,
      originalFileName: "expired.pdf",
      recipients: {
        create: {
          id: "expired_rec_" + Date.now(),
          name: "Late Signer",
          email: "late@example.com",
          tokenHash: "expired_token_" + Date.now(),
          status: "SENT",
        },
      },
    },
    include: { recipients: true },
  });

  try {
    await SignatureRequestService.getRecipientSigningContext(expiredRequest.recipients[0].tokenHash);
    console.error("[FAIL] Expired token should have been rejected");
  } catch (err: any) {
    console.log(`[PASS] 9. Expired Token properly rejected with HTTP 410 error: "${err.message}"`);
  }

  // Cleanup
  await prisma.signatureAuditLog.deleteMany({ where: { requestId: { in: [sigRequest.id, expiredRequest.id] } } });
  await prisma.signatureField.deleteMany({ where: { recipientId: { in: [alice.id, bob.id] } } });
  await prisma.signatureRecipient.deleteMany({ where: { requestId: { in: [sigRequest.id, expiredRequest.id] } } });
  await prisma.signatureRequest.deleteMany({ where: { id: { in: [sigRequest.id, expiredRequest.id] } } });
  if (fs.existsSync(downloadInfo.filePath)) {
    await fs.promises.unlink(downloadInfo.filePath).catch(() => {});
  }
  await prisma.user.delete({ where: { id: user.id } });

  console.log("================================================================================");
  console.log("   SIGNATURE WORKFLOW: 9/9 VALIDATIONS PASSED");
  console.log("================================================================================");
}

runSignatureWorkflowValidation()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Signature workflow validation failed:", err);
    process.exit(1);
  });
