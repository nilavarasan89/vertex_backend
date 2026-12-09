import fs from "fs";
import path from "path";
import crypto from "crypto";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import { EmailService } from "./email.service";
import { env } from "../config/environment";

export interface RecipientInput {
  name: string;
  email: string;
  orderIndex?: number;
}

export interface FieldInput {
  recipientEmail: string;
  fieldType: "SIGNATURE" | "INITIALS" | "DATE" | "NAME" | "TEXT";
  pageIndex: number;
  normalizedX: number;
  normalizedY: number;
  normalizedWidth: number;
  normalizedHeight: number;
  isRequired?: boolean;
}

export interface CreateSignatureRequestInput {
  title: string;
  message?: string;
  signingOrder?: "PARALLEL" | "SEQUENTIAL";
  expiresInDays?: number;
  documentId?: string;
  recipients: RecipientInput[];
  fields: FieldInput[];
  sendImmediately?: boolean;
  publicBaseUrl?: string;
}

export interface EmailDeliveryItem {
  recipientId: string;
  email: string;
  name: string;
  delivered: boolean;
  status: "PENDING" | "ACCEPTED" | "FAILED";
  messageId?: string;
  reason?: string;
  signingUrl: string;
}

export interface EmailDeliverySummary {
  smtpConfigured: boolean;
  totalTargets: number;
  acceptedCount: number;
  failedCount: number;
}

export class SignatureRequestService {
  private static readonly STORAGE_DIR = path.resolve(process.cwd(), "storage", "signature_requests");

  private static ensureStorageDir() {
    if (!fs.existsSync(this.STORAGE_DIR)) {
      fs.mkdirSync(this.STORAGE_DIR, { recursive: true });
    }
  }

  /**
   * Generates a cryptographically strong, unguessable token for recipient signing links.
   */
  public static generateSecureToken(): string {
    return crypto.randomBytes(32).toString("hex");
  }

  /**
   * Creates a new signature request with recipients, fields, and initial audit log.
   */
  public static async createRequest(
    senderId: string,
    senderEmail: string,
    senderName: string,
    input: CreateSignatureRequestInput,
    fileBuffer: Buffer,
    originalFileName: string
  ) {
    this.ensureStorageDir();

    if (!input.recipients || input.recipients.length === 0) {
      throw new AppError(400, "InvalidRecipients", "At least one recipient is required.");
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const seenEmails = new Set<string>();
    for (const rec of input.recipients) {
      const cleanEmail = (rec.email || "").trim().toLowerCase();
      if (!rec.name || !rec.name.trim()) {
        throw new AppError(400, "InvalidRecipients", "Every recipient must have a name.");
      }
      if (!emailRegex.test(cleanEmail)) {
        throw new AppError(400, "InvalidRecipientEmail", `Invalid recipient email address: ${rec.email}`);
      }
      if (seenEmails.has(cleanEmail)) {
        throw new AppError(400, "DuplicateRecipient", `Duplicate recipient email: ${cleanEmail}`);
      }
      seenEmails.add(cleanEmail);
    }

    // Prevent accidental duplicate submissions within 10 seconds
    const normalizedTitle = input.title.trim() || originalFileName;
    const tenSecondsAgo = new Date(Date.now() - 10 * 1000);
    const recentDuplicate = await prisma.signatureRequest.findFirst({
      where: {
        senderId,
        title: normalizedTitle,
        originalFileName,
        createdAt: { gte: tenSecondsAgo },
      },
    });
    if (recentDuplicate) {
      throw new AppError(
        409,
        "DuplicateSubmission",
        "This signature request was already submitted a moment ago."
      );
    }

    const signingOrder = input.signingOrder || "PARALLEL";
    const expiresInDays = input.expiresInDays && input.expiresInDays > 0 ? input.expiresInDays : 14;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const requestId = crypto.randomUUID();
    const originalStorageFileName = `original_${requestId}.pdf`;
    const originalStoragePath = path.join(this.STORAGE_DIR, originalStorageFileName);

    await fs.promises.writeFile(originalStoragePath, fileBuffer);

    const initialStatus = input.sendImmediately !== false ? "SENT" : "DRAFT";

    // Prepare recipients with unique tokens
    const recipientRecords = input.recipients.map((rec, index) => ({
      id: crypto.randomUUID(),
      name: rec.name.trim(),
      email: rec.email.trim().toLowerCase(),
      orderIndex: rec.orderIndex ?? index,
      tokenHash: this.generateSecureToken(),
      status: initialStatus === "SENT" ? "SENT" : "PENDING",
    }));

    // Map recipient email to recipient id
    const recipientMap = new Map<string, string>();
    for (const r of recipientRecords) {
      recipientMap.set(r.email, r.id);
    }

    // Prepare fields
    const fieldRecords = (input.fields || []).map((f) => {
      const recipientId = recipientMap.get(f.recipientEmail.trim().toLowerCase()) || recipientRecords[0].id;
      return {
        id: crypto.randomUUID(),
        recipientId,
        fieldType: f.fieldType,
        pageIndex: f.pageIndex,
        normalizedX: f.normalizedX,
        normalizedY: f.normalizedY,
        normalizedWidth: f.normalizedWidth,
        normalizedHeight: f.normalizedHeight,
        isRequired: f.isRequired !== false,
      };
    });

    const created = await prisma.$transaction(async (tx) => {
      const request = await tx.signatureRequest.create({
        data: {
          id: requestId,
          senderId,
          documentId: input.documentId || null,
          title: input.title.trim() || originalFileName,
          message: input.message?.trim() || null,
          originalFileName,
          originalStoragePath,
          signingOrder,
          status: initialStatus,
          expiresAt,
          recipients: {
            create: recipientRecords.map((r) => ({
              id: r.id,
              name: r.name,
              email: r.email,
              orderIndex: r.orderIndex,
              tokenHash: r.tokenHash,
              status: r.status,
            })),
          },
          fields: {
            create: fieldRecords.map((f) => ({
              id: f.id,
              recipientId: f.recipientId,
              fieldType: f.fieldType,
              pageIndex: f.pageIndex,
              normalizedX: f.normalizedX,
              normalizedY: f.normalizedY,
              normalizedWidth: f.normalizedWidth,
              normalizedHeight: f.normalizedHeight,
              isRequired: f.isRequired,
            })),
          },
          auditLogs: {
            create: [
              {
                action: "CREATED",
                actorEmail: senderEmail,
                actorName: senderName,
                details: `Document "${input.title}" uploaded and signature request drafted with ${recipientRecords.length} recipients.`,
              },
              ...(initialStatus === "SENT"
                ? [
                    {
                      action: "SENT",
                      actorEmail: senderEmail,
                      actorName: senderName,
                      details: `Signature request dispatched to ${
                        signingOrder === "SEQUENTIAL" ? "first recipient" : "all recipients"
                      }.`,
                    },
                  ]
                : []),
            ],
          },
        },
        include: {
          recipients: true,
          fields: true,
          auditLogs: {
            orderBy: { timestamp: "asc" },
          },
        },
      });

      return request;
    });

    // If sent immediately, dispatch emails and capture truthful delivery status
    const emailDelivery: EmailDeliveryItem[] = [];
    const smtpConfigured = EmailService.isConfigured() || EmailService.invitationSendOverride !== null;

    if (initialStatus === "SENT") {
      const publicBaseUrl = (
        input.publicBaseUrl ||
        process.env.API_BASE_URL ||
        "http://localhost:5000"
      ).replace(/\/+$/, "");
      const targets =
        signingOrder === "SEQUENTIAL"
          ? created.recipients.filter((r) => r.orderIndex === 0)
          : created.recipients;

      for (const target of targets) {
        const signingUrl = `${publicBaseUrl}/api/signature-requests/sign/${target.tokenHash}`;
        const sendRes = await EmailService.sendSignatureInvitationEmail(
          target.email,
          target.name,
          senderName,
          created.title,
          signingUrl,
          created.message || undefined,
          created.expiresAt || undefined
        );

        const deliveryStatus: "ACCEPTED" | "FAILED" = sendRes.delivered ? "ACCEPTED" : "FAILED";
        emailDelivery.push({
          recipientId: target.id,
          email: target.email,
          name: target.name,
          delivered: sendRes.delivered,
          status: deliveryStatus,
          messageId: sendRes.messageId,
          reason: sendRes.reason,
          signingUrl,
        });

        await prisma.signatureAuditLog.create({
          data: {
            requestId: created.id,
            action: sendRes.delivered ? "EMAIL_ACCEPTED" : "EMAIL_FAILED",
            actorEmail: target.email,
            actorName: target.name,
            details: sendRes.delivered
              ? `Invitation email accepted by SMTP provider for ${target.email} (Message-ID: ${sendRes.messageId || "n/a"}).`
              : `Email not delivered to ${target.email}: ${sendRes.reason || "SMTP unavailable"}`,
          },
        });
      }
    }

    const acceptedCount = emailDelivery.filter((d) => d.delivered).length;
    const failedCount = emailDelivery.filter((d) => !d.delivered).length;

    return {
      ...created,
      emailDelivery,
      emailSummary: {
        smtpConfigured,
        totalTargets: emailDelivery.length,
        acceptedCount,
        failedCount,
      } satisfies EmailDeliverySummary,
    };
  }

  /**
   * Lists signature requests belonging to the authenticated user.
   * Automatically marks expired requests before filtering.
   */
  public static async listRequests(userId: string, statusFilter?: string) {
    // Auto-expire any active requests past expiresAt
    await prisma.signatureRequest.updateMany({
      where: {
        senderId: userId,
        expiresAt: { lt: new Date() },
        status: { in: ["DRAFT", "SENT", "VIEWED", "PARTIALLY_SIGNED"] },
      },
      data: { status: "EXPIRED" },
    });

    const where: any = { senderId: userId };
    if (statusFilter && statusFilter.toUpperCase() !== "ALL") {
      where.status = statusFilter.toUpperCase();
    }

    const requests = await prisma.signatureRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        recipients: {
          select: {
            id: true,
            name: true,
            email: true,
            orderIndex: true,
            status: true,
            signedAt: true,
            viewedAt: true,
          },
        },
        _count: {
          select: { fields: true, auditLogs: true },
        },
      },
    });

    return requests;
  }

  /**
   * Retrieves full details, recipients, fields, and audit trail for a specific request.
   */
  public static async getRequestById(userId: string, requestId: string) {
    const request = await prisma.signatureRequest.findFirst({
      where: { id: requestId, senderId: userId },
      include: {
        recipients: {
          orderBy: { orderIndex: "asc" },
        },
        fields: true,
        auditLogs: {
          orderBy: { timestamp: "asc" },
        },
      },
    });

    if (!request) {
      throw new AppError(404, "NotFound", "Signature request not found.");
    }

    return request;
  }

  /**
   * Cancels a pending or active signature request.
   */
  public static async cancelRequest(userId: string, userEmail: string, userName: string, requestId: string) {
    const request = await prisma.signatureRequest.findFirst({
      where: { id: requestId, senderId: userId },
    });

    if (!request) {
      throw new AppError(404, "NotFound", "Signature request not found.");
    }

    if (request.status === "COMPLETED") {
      throw new AppError(400, "AlreadyCompleted", "Cannot cancel a completed signature request.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const res = await tx.signatureRequest.update({
        where: { id: requestId },
        data: { status: "CANCELLED" },
        include: {
          recipients: true,
          auditLogs: { orderBy: { timestamp: "asc" } },
        },
      });

      await tx.signatureAuditLog.create({
        data: {
          requestId,
          action: "CANCELLED",
          actorEmail: userEmail,
          actorName: userName,
          details: `Signature request was cancelled by the sender.`,
        },
      });

      return res;
    });

    return updated;
  }

  /**
   * Sends a reminder email to all pending/viewed recipients.
   */
  public static async sendReminder(
    userId: string,
    userEmail: string,
    userName: string,
    requestId: string,
    publicBaseUrlOverride?: string
  ) {
    const request = await prisma.signatureRequest.findFirst({
      where: { id: requestId, senderId: userId },
      include: { recipients: true },
    });

    if (!request) {
      throw new AppError(404, "NotFound", "Signature request not found.");
    }

    if (request.status === "COMPLETED" || request.status === "CANCELLED" || request.status === "DECLINED") {
      throw new AppError(400, "InvalidState", `Cannot send reminder for request with status ${request.status}.`);
    }

    const publicBaseUrl = process.env.API_BASE_URL || publicBaseUrlOverride || "http://localhost:5000";
    const pendingRecipients = request.recipients.filter(
      (r) => r.status === "PENDING" || r.status === "SENT" || r.status === "VIEWED"
    );

    for (const target of pendingRecipients) {
      const signingUrl = `${publicBaseUrl}/api/signature-requests/sign/${target.tokenHash}`;
      await EmailService.sendSignatureInvitationEmail(
        target.email,
        target.name,
        userName,
        request.title,
        signingUrl,
        `REMINDER: Please review and sign "${request.title}"`,
        request.expiresAt || undefined
      );
    }

    await prisma.signatureAuditLog.create({
      data: {
        requestId,
        action: "REMINDER_SENT",
        actorEmail: userEmail,
        actorName: userName,
        details: `Reminder email dispatched to ${pendingRecipients.length} pending recipient(s).`,
      },
    });

    return { sentCount: pendingRecipients.length };
  }

  /**
   * Public token endpoint: Retrieves signing context for a recipient using secure token.
   */
  public static async getRecipientSigningContext(tokenHash: string, ipAddress?: string, userAgent?: string) {
    const recipient = await prisma.signatureRecipient.findUnique({
      where: { tokenHash },
      include: {
        request: {
          include: {
            fields: true,
            recipients: {
              select: { id: true, name: true, email: true, orderIndex: true, status: true },
              orderBy: { orderIndex: "asc" },
            },
          },
        },
        fields: true,
      },
    });

    if (!recipient) {
      throw new AppError(404, "InvalidToken", "The signing link is invalid or has expired.");
    }

    const request = recipient.request;

    // Check expiration
    if (request.expiresAt && new Date() > request.expiresAt) {
      if (request.status !== "EXPIRED") {
        await prisma.signatureRequest.update({
          where: { id: request.id },
          data: { status: "EXPIRED" },
        });
      }
      throw new AppError(410, "ExpiredLink", "This signature request has expired.");
    }

    if (request.status === "CANCELLED") {
      throw new AppError(410, "RequestCancelled", "This signature request was cancelled by the sender.");
    }

    // If sequential, verify recipient's turn
    if (request.signingOrder === "SEQUENTIAL") {
      const priorPending = request.recipients.find(
        (r) => r.orderIndex < recipient.orderIndex && r.status !== "SIGNED"
      );
      if (priorPending) {
        throw new AppError(
          403,
          "SequentialOrderPending",
          "It is not yet your turn to sign. The document is waiting for previous recipients."
        );
      }
    }

    // Mark VIEWED if first time
    if (recipient.status === "PENDING" || recipient.status === "SENT") {
      await prisma.$transaction([
        prisma.signatureRecipient.update({
          where: { id: recipient.id },
          data: {
            status: "VIEWED",
            viewedAt: new Date(),
            ipAddress: ipAddress || null,
            userAgent: userAgent || null,
          },
        }),
        ...(request.status === "SENT"
          ? [
              prisma.signatureRequest.update({
                where: { id: request.id },
                data: { status: "VIEWED" },
              }),
            ]
          : []),
        prisma.signatureAuditLog.create({
          data: {
            requestId: request.id,
            action: "VIEWED",
            actorEmail: recipient.email,
            actorName: recipient.name,
            details: `Document viewed by recipient ${recipient.name} (${recipient.email}).`,
            ipAddress: ipAddress || null,
          },
        }),
      ]);
    }

    return {
      requestId: request.id,
      title: request.title,
      message: request.message,
      status: request.status,
      signingOrder: request.signingOrder,
      expiresAt: request.expiresAt,
      recipient: {
        id: recipient.id,
        name: recipient.name,
        email: recipient.email,
        status: recipient.status,
        signedAt: recipient.signedAt,
      },
      fields: recipient.fields,
      allRecipients: request.recipients,
    };
  }

  /**
   * Public token endpoint: Submits signatures/values for a recipient's assigned fields.
   */
  public static async submitRecipientSignature(
    tokenHash: string,
    fieldValues: Array<{ fieldId: string; value: string }>,
    signatureData?: string,
    ipAddress?: string,
    userAgent?: string
  ) {
    const recipient = await prisma.signatureRecipient.findUnique({
      where: { tokenHash },
      include: {
        request: {
          include: {
            recipients: { orderBy: { orderIndex: "asc" } },
            fields: true,
          },
        },
        fields: true,
      },
    });

    if (!recipient) {
      throw new AppError(404, "InvalidToken", "The signing link is invalid or has expired.");
    }

    const request = recipient.request;

    if (recipient.status === "SIGNED") {
      throw new AppError(400, "AlreadySigned", "You have already completed signing this document.");
    }

    if (request.status === "CANCELLED" || request.status === "EXPIRED" || request.status === "DECLINED") {
      throw new AppError(400, "InvalidState", `Cannot sign a request that is ${request.status}.`);
    }

    // Update field values
    const valueMap = new Map<string, string>();
    for (const fv of fieldValues) {
      valueMap.set(fv.fieldId, fv.value);
    }

    const now = new Date();

    await prisma.$transaction(async (tx) => {
      for (const field of recipient.fields) {
        const val = valueMap.get(field.id) || (field.fieldType === "SIGNATURE" ? signatureData : null);
        if (field.isRequired && !val) {
          throw new AppError(400, "MissingRequiredField", `Field "${field.fieldType}" is required.`);
        }
        await tx.signatureField.update({
          where: { id: field.id },
          data: {
            value: val,
            signedAt: now,
          },
        });
      }

      await tx.signatureRecipient.update({
        where: { id: recipient.id },
        data: {
          status: "SIGNED",
          signedAt: now,
          signatureData: signatureData || null,
          ipAddress: ipAddress || null,
          userAgent: userAgent || null,
        },
      });

      await tx.signatureAuditLog.create({
        data: {
          requestId: request.id,
          action: "FIELD_SIGNED",
          actorEmail: recipient.email,
          actorName: recipient.name,
          details: `Recipient ${recipient.name} signed and completed ${recipient.fields.length} field(s).`,
          ipAddress: ipAddress || null,
        },
      });
    });

    // Check if all recipients have now signed
    const freshRecipients = await prisma.signatureRecipient.findMany({
      where: { requestId: request.id },
      orderBy: { orderIndex: "asc" },
    });

    const allSigned = freshRecipients.every((r) => r.id === recipient.id || r.status === "SIGNED");

    if (allSigned) {
      // Stamp signatures on PDF and mark COMPLETED
      await this.finalizeCompletedDocument(request.id);
    } else {
      // Mark partially signed
      await prisma.signatureRequest.update({
        where: { id: request.id },
        data: { status: "PARTIALLY_SIGNED" },
      });

      // If sequential, notify the next recipient
      if (request.signingOrder === "SEQUENTIAL") {
        const nextRecipient = freshRecipients.find((r) => r.status === "PENDING" || r.status === "SENT");
        if (nextRecipient) {
          await prisma.signatureRecipient.update({
            where: { id: nextRecipient.id },
            data: { status: "SENT" },
          });

          const publicBaseUrl = process.env.API_BASE_URL || "http://localhost:5000";
          const signingUrl = `${publicBaseUrl}/api/signature-requests/sign/${nextRecipient.tokenHash}`;
          await EmailService.sendSignatureInvitationEmail(
            nextRecipient.email,
            nextRecipient.name,
            "Vertex Docs Signatures",
            request.title,
            signingUrl,
            request.message || undefined,
            request.expiresAt || undefined
          );
        }
      }
    }

    return { success: true, allCompleted: allSigned };
  }

  /**
   * Public token endpoint: Declines the signing request with a reason.
   */
  public static async declineRecipientSignature(
    tokenHash: string,
    reason: string,
    ipAddress?: string
  ) {
    const recipient = await prisma.signatureRecipient.findUnique({
      where: { tokenHash },
      include: { request: true },
    });

    if (!recipient) {
      throw new AppError(404, "InvalidToken", "The signing link is invalid.");
    }

    const request = recipient.request;

    await prisma.$transaction([
      prisma.signatureRecipient.update({
        where: { id: recipient.id },
        data: {
          status: "DECLINED",
          declineReason: reason.trim(),
        },
      }),
      prisma.signatureRequest.update({
        where: { id: request.id },
        data: { status: "DECLINED" },
      }),
      prisma.signatureAuditLog.create({
        data: {
          requestId: request.id,
          action: "DECLINED",
          actorEmail: recipient.email,
          actorName: recipient.name,
          details: `Signature declined by ${recipient.name} (${recipient.email}). Reason: "${reason.trim()}"`,
          ipAddress: ipAddress || null,
        },
      }),
    ]);

    return { success: true, declined: true };
  }

  /**
   * Finalizes the signed PDF document by stamping fields, signatures, and audit summary onto the document.
   */
  private static async finalizeCompletedDocument(requestId: string) {
    const request = await prisma.signatureRequest.findUnique({
      where: { id: requestId },
      include: {
        recipients: { orderBy: { orderIndex: "asc" } },
        fields: { include: { recipient: true } },
        auditLogs: { orderBy: { timestamp: "asc" } },
        sender: true,
      },
    });

    if (!request) return;

    try {
      const originalBytes = await fs.promises.readFile(request.originalStoragePath);
      const pdfDoc = await PDFDocument.load(originalBytes);
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

      const pages = pdfDoc.getPages();

      // Stamp each field onto its corresponding page
      for (const field of request.fields) {
        if (field.pageIndex < 0 || field.pageIndex >= pages.length) continue;
        const page = pages[field.pageIndex];
        const { width: pageWidth, height: pageHeight } = page.getSize();

        // Convert normalized coordinates (0..1) to PDF points
        const boxX = field.normalizedX * pageWidth;
        // In PDF coordinates, (0,0) is bottom-left
        const boxY = pageHeight - (field.normalizedY * pageHeight) - (field.normalizedHeight * pageHeight);
        const boxW = Math.max(field.normalizedWidth * pageWidth, 40);
        const boxH = Math.max(field.normalizedHeight * pageHeight, 20);

        if (field.fieldType === "SIGNATURE" || field.fieldType === "INITIALS") {
          // If signatureData is a base64 png image
          const sigData = field.value || field.recipient.signatureData;
          if (sigData && sigData.startsWith("data:image/png;base64,")) {
            try {
              const base64Clean = sigData.replace(/^data:image\/png;base64,/, "");
              const imageBytes = Buffer.from(base64Clean, "base64");
              const embeddedImage = await pdfDoc.embedPng(imageBytes);
              page.drawImage(embeddedImage, {
                x: boxX,
                y: boxY,
                width: boxW,
                height: boxH,
              });
            } catch {
              // Fallback text stamp
              page.drawText(`[Signed: ${field.recipient.name}]`, {
                x: boxX + 4,
                y: boxY + 4,
                size: 10,
                font: fontBold,
                color: rgb(0.1, 0.2, 0.6),
              });
            }
          } else {
            page.drawText(`[Signed by ${field.recipient.name}]`, {
              x: boxX + 4,
              y: boxY + 4,
              size: 10,
              font: fontBold,
              color: rgb(0.1, 0.2, 0.6),
            });
          }
        } else if (field.fieldType === "DATE") {
          const dateStr = field.signedAt
            ? field.signedAt.toLocaleDateString()
            : new Date().toLocaleDateString();
          page.drawText(dateStr, {
            x: boxX + 4,
            y: boxY + 4,
            size: 10,
            font,
            color: rgb(0.1, 0.1, 0.1),
          });
        } else if (field.fieldType === "NAME") {
          page.drawText(field.recipient.name, {
            x: boxX + 4,
            y: boxY + 4,
            size: 10,
            font: fontBold,
            color: rgb(0.1, 0.1, 0.1),
          });
        } else {
          // TEXT
          page.drawText(field.value || "", {
            x: boxX + 4,
            y: boxY + 4,
            size: 10,
            font,
            color: rgb(0.1, 0.1, 0.1),
          });
        }
      }

      // Append an immutable Certified Completion Audit Certificate page
      const auditPage = pdfDoc.addPage([612, 792]); // Standard US Letter
      const { width: certW, height: certH } = auditPage.getSize();

      auditPage.drawText("VERTEX DOCS — CERTIFIED AUDIT TRAIL & COMPLETION SUMMARY", {
        x: 40,
        y: certH - 50,
        size: 13,
        font: fontBold,
        color: rgb(0.2, 0.2, 0.6),
      });

      auditPage.drawLine({
        start: { x: 40, y: certH - 60 },
        end: { x: certW - 40, y: certH - 60 },
        thickness: 1.5,
        color: rgb(0.2, 0.2, 0.6),
      });

      let currY = certH - 85;
      auditPage.drawText(`Document Title: ${request.title}`, { x: 40, y: currY, size: 10, font: fontBold });
      currY -= 16;
      auditPage.drawText(`Request ID: ${request.id}`, { x: 40, y: currY, size: 9, font });
      currY -= 16;
      auditPage.drawText(`Sender: ${request.sender.fullName || request.sender.email} (${request.sender.email})`, {
        x: 40,
        y: currY,
        size: 9,
        font,
      });
      currY -= 16;
      auditPage.drawText(`Date Completed: ${new Date().toUTCString()}`, { x: 40, y: currY, size: 9, font });
      currY -= 26;

      auditPage.drawText("SIGNING RECIPIENTS:", { x: 40, y: currY, size: 10, font: fontBold });
      currY -= 16;
      for (const rec of request.recipients) {
        auditPage.drawText(
          `• ${rec.name} <${rec.email}> - Status: ${rec.status} (Signed: ${rec.signedAt?.toUTCString() || "N/A"})`,
          { x: 50, y: currY, size: 9, font }
        );
        currY -= 14;
      }
      currY -= 16;

      auditPage.drawText("VERIFIED AUDIT LOG EVENTS:", { x: 40, y: currY, size: 10, font: fontBold });
      currY -= 16;
      for (const log of request.auditLogs.slice(0, 15)) {
        auditPage.drawText(
          `[${log.timestamp.toISOString()}] ${log.action} - ${log.actorEmail}: ${log.details || ""}`,
          { x: 50, y: currY, size: 8, font }
        );
        currY -= 13;
      }

      auditPage.drawText("This certificate verifies the digital signing workflow executed on Vertex Docs Mobile.", {
        x: 40,
        y: 40,
        size: 8,
        font,
        color: rgb(0.5, 0.5, 0.5),
      });

      const completedBytes = await pdfDoc.save();
      const signedStorageFileName = `completed_${request.id}.pdf`;
      const signedStoragePath = path.join(this.STORAGE_DIR, signedStorageFileName);

      await fs.promises.writeFile(signedStoragePath, completedBytes);

      await prisma.$transaction([
        prisma.signatureRequest.update({
          where: { id: request.id },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            signedStoragePath,
          },
        }),
        prisma.signatureAuditLog.create({
          data: {
            requestId: request.id,
            action: "COMPLETED",
            actorEmail: "system@vertexdocs.com",
            actorName: "Vertex Docs System",
            details: "All recipients have signed. Final document generated with certified audit trail.",
          },
        }),
      ]);

      // Send completion email notifications to sender and all recipients
      const publicBaseUrl = process.env.API_BASE_URL || "http://localhost:5000";
      const downloadUrl = `${publicBaseUrl}/api/signature-requests/${request.id}/download?type=completed`;

      await EmailService.sendSignatureCompletionEmail(
        request.sender.email,
        request.sender.fullName || "Sender",
        request.title,
        downloadUrl
      );

      for (const rec of request.recipients) {
        await EmailService.sendSignatureCompletionEmail(
          rec.email,
          rec.name,
          request.title,
          downloadUrl
        );
      }
    } catch (err: any) {
      console.error("[SignatureRequestService] Failed to finalize completed document:", err);
    }
  }

  /**
   * Returns storage file path for downloading original or completed document.
   * Enforces either sender ownership or a valid recipient signing token for this request.
   */
  public static async getDocumentFilePath(
    requestId: string,
    type: "original" | "completed" = "completed",
    auth?: { senderId?: string; tokenHash?: string }
  ) {
    const request = await prisma.signatureRequest.findUnique({
      where: { id: requestId },
      include: { recipients: { select: { tokenHash: true } } },
    });

    if (!request) {
      throw new AppError(404, "NotFound", "Signature request not found.");
    }

    const isSender = Boolean(auth?.senderId && request.senderId === auth.senderId);
    const isValidRecipient = Boolean(
      auth?.tokenHash && request.recipients.some((r) => r.tokenHash === auth.tokenHash)
    );

    if (!isSender && !isValidRecipient) {
      throw new AppError(
        403,
        "Forbidden",
        "Valid sender authentication or recipient signing token is required to download this document."
      );
    }

    if (type === "completed" && request.signedStoragePath && fs.existsSync(request.signedStoragePath)) {
      return {
        filePath: request.signedStoragePath,
        fileName: `Signed_${request.originalFileName}`,
      };
    }

    if (fs.existsSync(request.originalStoragePath)) {
      return {
        filePath: request.originalStoragePath,
        fileName: request.originalFileName,
      };
    }

    throw new AppError(404, "FileNotFound", "Document file could not be located on storage.");
  }
}
