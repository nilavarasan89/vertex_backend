import { Request, Response, NextFunction } from "express";
import fs from "fs";
import { AppError } from "../errors/app-error";
import { SignatureRequestService } from "../services/signature-request.service";
import { DocumentService } from "../services/document.service";
import { S3Service } from "../services/s3.service";
import { prisma } from "../lib/prisma";
import { verifyAccessToken } from "../utils/token";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export class SignatureRequestController {
  /**
   * POST /api/signature-requests
   */
  public static async createRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = (req as any).user;
      const senderId = user.id;
      const senderEmail = user.email;
      const senderName = user.fullName || user.email;

      let fileBuffer: Buffer;
      let fileName: string;

      if (req.file) {
        fileBuffer = await fs.promises.readFile(req.file.path);
        fileName = req.file.originalname;
        await fs.promises.unlink(req.file.path).catch(() => {});
      } else if (req.body.documentId) {
        const downloadInfo = await DocumentService.getDocumentForDownload(req.body.documentId, senderId);
        if (downloadInfo.isS3 && downloadInfo.s3Key) {
          const { stream } = await S3Service.getObjectStream(downloadInfo.s3Key);
          const chunks: Buffer[] = [];
          for await (const chunk of stream) {
            chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
          }
          fileBuffer = Buffer.concat(chunks);
        } else if (downloadInfo.absoluteFilePath) {
          fileBuffer = await fs.promises.readFile(downloadInfo.absoluteFilePath);
        } else {
          throw new AppError(404, "FileNotFound", "Document file could not be read.");
        }
        fileName = downloadInfo.document.fileName;
      } else {
        throw new AppError(400, "MissingFile", "Either a PDF file upload or a valid documentId is required.");
      }

      // Parse JSON fields if multipart form data was used
      let recipients = req.body.recipients;
      if (typeof recipients === "string") {
        try {
          recipients = JSON.parse(recipients);
        } catch {
          throw new AppError(400, "InvalidFormat", "recipients must be a valid JSON array.");
        }
      }

      let fields = req.body.fields;
      if (typeof fields === "string") {
        try {
          fields = JSON.parse(fields);
        } catch {
          fields = [];
        }
      }

      const publicBaseUrl = `${req.protocol}://${req.get("host")}`;
      const input = {
        title: req.body.title || fileName,
        message: req.body.message,
        signingOrder: req.body.signingOrder,
        expiresInDays: req.body.expiresInDays ? parseInt(req.body.expiresInDays, 10) : undefined,
        documentId: req.body.documentId,
        recipients,
        fields,
        sendImmediately: req.body.sendImmediately !== "false" && req.body.sendImmediately !== false,
        publicBaseUrl,
      };

      const result = await SignatureRequestService.createRequest(
        senderId,
        senderEmail,
        senderName,
        input,
        fileBuffer,
        fileName
      );

      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/signature-requests
   */
  public static async listRequests(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = (req as any).user.id;
      const status = req.query.status as string | undefined;

      const requests = await SignatureRequestService.listRequests(userId, status);

      res.json({
        success: true,
        data: requests,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/signature-requests/:id
   */
  public static async getRequestById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = (req as any).user.id;
      const requestId = String(req.params.id);

      const request = await SignatureRequestService.getRequestById(userId, requestId);

      res.json({
        success: true,
        data: request,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/signature-requests/:id/cancel
   */
  public static async cancelRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = (req as any).user;
      const requestId = String(req.params.id);

      const result = await SignatureRequestService.cancelRequest(
        user.id,
        user.email,
        user.fullName || user.email,
        requestId
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/signature-requests/:id/remind
   */
  public static async sendReminder(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const user = (req as any).user;
      const requestId = String(req.params.id);

      const publicBaseUrl = `${req.protocol}://${req.get("host")}`;
      const result = await SignatureRequestService.sendReminder(
        user.id,
        user.email,
        user.fullName || user.email,
        requestId,
        publicBaseUrl
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/signature-requests/sign/:token (Public)
   */
  public static async getSigningContext(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = String(req.params.token);
      const ip = (req.headers["x-forwarded-for"] as string) || req.socket.remoteAddress;
      const ua = req.headers["user-agent"];

      const context = await SignatureRequestService.getRecipientSigningContext(token, ip, ua);

      if (req.headers.accept?.includes("text/html") && req.query.format !== "json") {
        const safeTitle = escapeHtml(context.title || "Signature Request");
        const safeRecipientName = escapeHtml(context.recipient.name || "Recipient");
        const safeRecipientEmail = escapeHtml(context.recipient.email || "");
        const safeStatus = escapeHtml(context.recipient.status || "SENT");
        const safeMessage = escapeHtml(context.message || "");
        const downloadUrl = `/api/signature-requests/${encodeURIComponent(context.requestId)}/download?type=original&token=${encodeURIComponent(token)}`;
        const completedDownloadUrl = `/api/signature-requests/${encodeURIComponent(context.requestId)}/download?type=completed&token=${encodeURIComponent(token)}`;
        const canSign = context.recipient.status !== "SIGNED" && context.recipient.status !== "DECLINED";
        const fieldIds = JSON.stringify((context.fields || []).map((f: any) => f.id));

        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JM Vertex Docs — ${safeTitle}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 560px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 24px; }
    h1 { font-size: 20px; margin: 0 0 8px; }
    .muted { color: #94a3b8; font-size: 14px; margin-bottom: 16px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; background: #1d4ed8; color: #fff; margin-bottom: 16px; }
    .btn { display: inline-block; padding: 12px 18px; border-radius: 10px; border: 0; font-weight: 700; cursor: pointer; text-decoration: none; font-size: 14px; }
    .btn-primary { background: #2563eb; color: #fff; }
    .btn-danger { background: #dc2626; color: #fff; margin-left: 8px; }
    .btn-secondary { background: #334155; color: #f8fafc; margin-bottom: 16px; }
    input[type="text"] { width: 100%; box-sizing: border-box; padding: 12px; border-radius: 10px; border: 1px solid #475569; background: #0f172a; color: #fff; margin: 8px 0 14px; }
    .status-box { margin-top: 14px; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${safeStatus}</div>
    <h1>${safeTitle}</h1>
    <div class="muted">Recipient: ${safeRecipientName} (${safeRecipientEmail})</div>
    ${safeMessage ? `<p>${safeMessage}</p>` : ""}
    <a class="btn btn-secondary" href="${canSign ? downloadUrl : completedDownloadUrl}" target="_blank">Download Document PDF</a>
    ${canSign ? `
    <div>
      <label for="sigName">Type your full legal name to sign</label>
      <input id="sigName" type="text" value="${safeRecipientName}" placeholder="Full Name" />
      <button class="btn btn-primary" onclick="submitSignature()">Sign Document</button>
      <button class="btn btn-danger" onclick="declineSignature()">Decline</button>
    </div>` : `<p>Your response has already been recorded as <strong>${safeStatus}</strong>.</p>`}
    <div id="result" class="status-box"></div>
  </div>
  <script>
    const token = ${JSON.stringify(token)};
    const fieldIds = ${fieldIds};
    async function submitSignature() {
      const name = document.getElementById('sigName').value.trim();
      if (!name) { alert('Please enter your full name'); return; }
      const canvas = document.createElement('canvas');
      canvas.width = 400; canvas.height = 100;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,400,100);
      ctx.fillStyle = '#0f172a'; ctx.font = 'italic 28px Georgia, serif';
      ctx.fillText(name, 20, 60);
      const signatureBase64 = canvas.toDataURL('image/png');
      const fieldsData = fieldIds.map(id => ({ fieldId: id, value: name, signatureBase64 }));
      const res = await fetch('/api/signature-requests/sign/' + encodeURIComponent(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signatureBase64, typedName: name, fieldsData })
      });
      const json = await res.json();
      document.getElementById('result').textContent = res.ok ? 'Document signed successfully.' : (json.message || 'Signing failed.');
      if (res.ok) setTimeout(() => location.reload(), 800);
    }
    async function declineSignature() {
      const reason = prompt('Reason for declining (optional):') || '';
      const res = await fetch('/api/signature-requests/sign/' + encodeURIComponent(token) + '/decline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      const json = await res.json();
      document.getElementById('result').textContent = res.ok ? 'Request declined.' : (json.message || 'Decline failed.');
      if (res.ok) setTimeout(() => location.reload(), 800);
    }
  </script>
</body>
</html>`);
        return;
      }

      res.json({
        success: true,
        data: context,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/signature-requests/sign/:token (Public)
   */
  public static async submitSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = String(req.params.token);
      const { fieldValues, signatureData } = req.body;
      const ip = (req.headers["x-forwarded-for"] as string) || req.socket.remoteAddress;
      const ua = req.headers["user-agent"];

      const result = await SignatureRequestService.submitRecipientSignature(
        token,
        fieldValues || [],
        signatureData,
        ip,
        ua
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/signature-requests/sign/:token/decline (Public)
   */
  public static async declineSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = String(req.params.token);
      const { reason } = req.body;
      const ip = (req.headers["x-forwarded-for"] as string) || req.socket.remoteAddress;

      const result = await SignatureRequestService.declineRecipientSignature(
        token,
        reason || "No reason specified.",
        ip
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/signature-requests/:id/download
   */
  public static async downloadDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const requestId = String(req.params.id);
      const type = (req.query.type as "original" | "completed") || "completed";
      const tokenHash = typeof req.query.token === "string" ? req.query.token.trim() : undefined;

      let senderId: string | undefined;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith("Bearer ")) {
        try {
          const payload = verifyAccessToken(authHeader.substring(7).trim());
          senderId = payload.sub;
        } catch {
          senderId = undefined;
        }
      }

      const fileInfo = await SignatureRequestService.getDocumentFilePath(requestId, type, {
        senderId,
        tokenHash,
      });

      res.download(fileInfo.filePath, fileInfo.fileName);
    } catch (err) {
      next(err);
    }
  }
}
