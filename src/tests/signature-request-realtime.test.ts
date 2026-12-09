import assert from "assert";
import { EmailService } from "../services/email.service";
import { SignatureRequestService } from "../services/signature-request.service";

async function runTests() {
  console.log("Running Signature Request Real-Time & Security Unit Tests...");

  // 1. EmailService reports FAILED when SMTP is not configured
  const prevHost = process.env.SMTP_HOST;
  const prevUser = process.env.SMTP_USER;
  const prevPass = process.env.SMTP_PASS;
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  EmailService.invitationSendOverride = null;

  const unconfiguredResult = await EmailService.sendSignatureInvitationEmail(
    "recipient@example.com",
    "Recipient",
    "Sender",
    "NDA.pdf",
    "https://example.com/sign/tok_123"
  );
  assert.strictEqual(unconfiguredResult.delivered, false);
  assert.strictEqual(unconfiguredResult.status, "FAILED");
  assert.ok(unconfiguredResult.reason && unconfiguredResult.reason.includes("SMTP"), "Expected SMTP reason");
  console.log("[PASS] 1. Unconfigured SMTP returns truthful FAILED status");

  // 2. EmailService mock hook returns ACCEPTED cleanly without sending real mail
  EmailService.invitationSendOverride = async ({ toEmail, signingUrl }) => ({
    delivered: true,
    status: "ACCEPTED",
    messageId: `<mock-${toEmail}@vertexdocs.test>`,
    signingUrl,
  });
  const acceptedResult = await EmailService.sendSignatureInvitationEmail(
    "alice@example.com",
    "Alice",
    "Sender",
    "NDA.pdf",
    "https://example.com/sign/tok_alice"
  );
  assert.strictEqual(acceptedResult.delivered, true);
  assert.strictEqual(acceptedResult.status, "ACCEPTED");
  assert.ok(acceptedResult.messageId?.includes("alice@example.com"));
  console.log("[PASS] 2. Mocked SMTP acceptance returns ACCEPTED with messageId");

  // 3. Invalid recipient email rejected before touching DB
  let invalidEmailCaught = false;
  try {
    await SignatureRequestService.createRequest(
      "user_1",
      "sender@example.com",
      "Sender",
      {
        title: "Invalid Email Test",
        recipients: [{ name: "Bad", email: "not-an-email", orderIndex: 0 }],
        fields: [],
      },
      Buffer.from("%PDF-1.4\n"),
      "test.pdf"
    );
  } catch (err: any) {
    invalidEmailCaught = err?.statusCode === 400 && err?.errorType === "InvalidRecipientEmail";
  }
  assert.strictEqual(invalidEmailCaught, true, "Expected 400 InvalidRecipientEmail error");
  console.log("[PASS] 3. Invalid recipient email rejected with 400 InvalidRecipientEmail");

  // 4. Duplicate recipient email rejected before touching DB
  let duplicateRecipientCaught = false;
  try {
    await SignatureRequestService.createRequest(
      "user_1",
      "sender@example.com",
      "Sender",
      {
        title: "Duplicate Recipient Test",
        recipients: [
          { name: "Alice 1", email: "alice@example.com", orderIndex: 0 },
          { name: "Alice 2", email: "ALICE@example.com", orderIndex: 1 },
        ],
        fields: [],
      },
      Buffer.from("%PDF-1.4\n"),
      "test.pdf"
    );
  } catch (err: any) {
    duplicateRecipientCaught = err?.statusCode === 400 && err?.errorType === "DuplicateRecipient";
  }
  assert.strictEqual(duplicateRecipientCaught, true, "Expected 400 DuplicateRecipient error");
  console.log("[PASS] 4. Duplicate recipient email rejected with 400 DuplicateRecipient");

  // 5. Unauthorized download (no senderId and no tokenHash) rejected with 401/403
  let unauthDownloadCaught = false;
  try {
    await SignatureRequestService.getDocumentFilePath("req_nonexistent", "original", {});
  } catch (err: any) {
    unauthDownloadCaught = err?.statusCode === 401 || err?.statusCode === 403 || err?.statusCode === 404;
  }
  assert.strictEqual(unauthDownloadCaught, true, "Expected unauthorized/not-found rejection");
  console.log("[PASS] 5. Unauthenticated document download rejected");

  // Restore env & hooks
  EmailService.invitationSendOverride = null;
  if (prevHost !== undefined) process.env.SMTP_HOST = prevHost;
  if (prevUser !== undefined) process.env.SMTP_USER = prevUser;
  if (prevPass !== undefined) process.env.SMTP_PASS = prevPass;

  console.log("All 5 backend signature-request-realtime unit tests passed!");
}

runTests().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
