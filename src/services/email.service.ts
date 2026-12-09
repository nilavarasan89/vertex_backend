import nodemailer from "nodemailer";
import { Resend } from "resend";
import { env } from "../config/environment";

export interface EmailSendResult {
  delivered: boolean;
  status?: "PENDING" | "ACCEPTED" | "FAILED";
  messageId?: string;
  reason?: string;
}

export class EmailService {
  /**
   * Optional test hook to intercept invitation emails without sending real SMTP traffic.
   */
  public static invitationSendOverride:
    | ((params: {
        toEmail: string;
        recipientName: string;
        senderName: string;
        documentTitle: string;
        signingUrl: string;
      }) => Promise<EmailSendResult & { signingUrl: string }>)
    | null = null;

  /**
   * Optional test hook to intercept password-reset OTP emails without hitting Resend API.
   */
  public static passwordResetSendOverride:
    | ((params: { toEmail: string; otp: string }) => Promise<EmailSendResult>)
    | null = null;

  /**
   * Checks whether Resend transactional email is configured.
   */
  public static isResendConfigured(): boolean {
    return Boolean(env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 0);
  }

  /**
   * Checks whether SMTP transport is configured via environment variables.
   */
  public static isConfigured(): boolean {
    const host = process.env.SMTP_HOST;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    return Boolean(host && user && pass && host !== "smtp.example.com");
  }

  /**
   * Sends a transactional password-reset OTP email via the official Resend SDK.
   * Never logs or returns the OTP value.
   */
  public static async sendPasswordResetOtpEmail(
    toEmail: string,
    otp: string
  ): Promise<EmailSendResult> {
    if (this.passwordResetSendOverride) {
      return this.passwordResetSendOverride({ toEmail, otp });
    }

    if (!this.isResendConfigured()) {
      console.warn("[EmailService] RESEND_API_KEY is not configured; cannot send password reset OTP.");
      return {
        delivered: false,
        status: "FAILED",
        reason: "Email delivery service is not configured.",
      };
    }

    try {
      const resend = new Resend(env.RESEND_API_KEY.trim());
      const fromAddress =
        env.EMAIL_FROM?.trim() || "JM Vertex Docs <onboarding@resend.dev>";

      const { data, error } = await resend.emails.send({
        from: fromAddress,
        to: [toEmail],
        subject: "JM Vertex Docs — Password Reset Verification Code",
        text:
          `Your JM Vertex Docs password reset verification code is: ${otp}\n\n` +
          `This single-use code expires in 5 minutes.\n` +
          `Security notice: Never share this verification code with anyone. JM Vertex Docs support will never ask for this code.\n` +
          `If you did not request a password reset, you can safely ignore this email.`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; border: 1px solid #1E293B; border-radius: 14px; background: #0B1220; color: #F8FAFC;">
            <div style="text-align: center; margin-bottom: 24px;">
              <h2 style="color: #F8FAFC; margin: 0; font-size: 22px; font-weight: 800; letter-spacing: 0.3px;">JM Vertex Docs</h2>
              <p style="color: #94A3B8; font-size: 13px; margin-top: 4px;">Account Security &amp; Password Recovery</p>
            </div>
            <p style="color: #E2E8F0; font-size: 15px; line-height: 1.55;">Hello,</p>
            <p style="color: #CBD5E1; font-size: 15px; line-height: 1.55;">Use the six-digit verification code below to reset the password for your JM Vertex Docs account:</p>
            <div style="margin: 24px 0; padding: 20px; background: #111C33; border: 1px solid #2563EB; border-radius: 12px; text-align: center;">
              <span style="font-size: 12px; font-weight: 700; text-transform: uppercase; color: #93C5FD; letter-spacing: 1.2px; display: block; margin-bottom: 8px;">6-Digit Verification Code</span>
              <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #FFFFFF; font-family: monospace;">${otp}</span>
            </div>
            <p style="color: #CBD5E1; font-size: 13px; line-height: 1.55; margin-bottom: 12px;">
              This code is valid for <strong>5 minutes</strong> and can only be used once.
            </p>
            <div style="padding: 12px 14px; background: #1E1B2E; border-left: 3px solid #F59E0B; border-radius: 6px; margin-bottom: 18px;">
              <p style="color: #FDE68A; font-size: 12px; line-height: 1.5; margin: 0;">
                <strong>Security Warning:</strong> Never share this code with anyone. JM Vertex Docs will never ask you for your OTP. If you did not request a password reset, please ignore this email.
              </p>
            </div>
            <hr style="border: none; border-top: 1px solid #1E293B; margin: 20px 0;" />
            <p style="color: #64748B; font-size: 11px; text-align: center; margin: 0;">JM Vertex Docs Mobile • Secure Document Intelligence</p>
          </div>
        `,
      });

      if (error) {
        console.error("[EmailService] Resend API returned an error:", error.message);
        return {
          delivered: false,
          status: "FAILED",
          reason: error.message || "Resend API failed to send email.",
        };
      }

      return {
        delivered: true,
        status: "ACCEPTED",
        messageId: data?.id,
      };
    } catch (err: any) {
      console.error("[EmailService] Failed to send password reset email via Resend:", err?.message || "Unknown error");
      return {
        delivered: false,
        status: "FAILED",
        reason: err?.message || "Failed to send verification email.",
      };
    }
  }

  /**
   * Backwards-compatible alias for password reset OTP email dispatch.
   */
  public static async sendPasswordResetEmail(
    toEmail: string,
    resetCode: string
  ): Promise<EmailSendResult> {
    return this.sendPasswordResetOtpEmail(toEmail, resetCode);
  }

  /**
   * Sends a document signature invitation email with a secure signing link.
   * If SMTP is not configured, logs the invitation link safely to the development console.
   */
  public static async sendSignatureInvitationEmail(
    toEmail: string,
    recipientName: string,
    senderName: string,
    documentTitle: string,
    signingUrl: string,
    message?: string,
    expiresAt?: Date
  ): Promise<EmailSendResult & { signingUrl: string }> {
    if (this.invitationSendOverride) {
      return this.invitationSendOverride({
        toEmail,
        recipientName,
        senderName,
        documentTitle,
        signingUrl,
      });
    }

    if (!this.isConfigured()) {
      if (process.env.NODE_ENV !== "test") {
        console.warn(
          `[EmailService] SMTP is not configured. Signature invitation link generated for <${toEmail}>.`
        );
      }
      return {
        delivered: false,
        status: "FAILED",
        reason: "SMTP is not configured in server environment.",
        signingUrl,
      };
    }

    try {
      const port = parseInt(process.env.SMTP_PORT || "587", 10);
      const secure = process.env.SMTP_SECURE === "true" || port === 465;

      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      const fromAddress =
        process.env.EMAIL_FROM || "Vertex Docs Signatures <signatures@vertexdocs.com>";

      const expirationText = expiresAt
        ? `This signing link will expire on ${expiresAt.toLocaleDateString()} at ${expiresAt.toLocaleTimeString()}.`
        : "Please review and sign this document at your earliest convenience.";

      const customMessageHtml = message
        ? `<div style="margin: 16px 0; padding: 14px; background: #F1F5F9; border-left: 4px solid #6366F1; border-radius: 4px; font-style: italic; color: #334155; font-size: 14px;">"${message}"</div>`
        : "";

      const info = await transporter.sendMail({
        from: fromAddress,
        to: toEmail,
        subject: `Action Required: Signature requested by ${senderName} on "${documentTitle}"`,
        text: `Hello ${recipientName},\n\n${senderName} has requested your signature on "${documentTitle}".\n\nReview and sign your document here:\n${signingUrl}\n\n${expirationText}\n\nVertex Docs Mobile Security`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 540px; margin: 0 auto; padding: 24px; border: 1px solid #E2E8F0; border-radius: 12px; background: #ffffff;">
            <div style="text-align: center; margin-bottom: 24px;">
              <h2 style="color: #4F46E5; margin: 0; font-size: 24px; font-weight: 800;">Vertex Docs Signatures</h2>
              <p style="color: #64748B; font-size: 14px; margin-top: 4px;">Verified Digital Document Signing</p>
            </div>
            <p style="color: #1E293B; font-size: 15px; line-height: 1.5;">Hello <strong>${recipientName}</strong>,</p>
            <p style="color: #1E293B; font-size: 15px; line-height: 1.5;"><strong>${senderName}</strong> has sent you a document to review and digitally sign:</p>
            <div style="margin: 20px 0; padding: 16px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px;">
              <div style="font-weight: 700; color: #0F172A; font-size: 16px;">📄 ${documentTitle}</div>
              ${customMessageHtml}
            </div>
            <div style="text-align: center; margin: 30px 0;">
              <a href="${signingUrl}" style="background-color: #6366F1; color: #ffffff; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 15px; text-decoration: none; display: inline-block; box-shadow: 0 4px 12px rgba(99, 102, 241, 0.25);">Review & Sign Document</a>
            </div>
            <p style="color: #64748B; font-size: 13px; line-height: 1.5; text-align: center;">${expirationText}</p>
            <p style="color: #94A3B8; font-size: 11px; word-break: break-all; text-align: center; margin-top: 12px;">Link: ${signingUrl}</p>
            <hr style="border: none; border-top: 1px solid #E2E8F0; margin: 24px 0;" />
            <p style="color: #94A3B8; font-size: 12px; text-align: center; margin: 0;">Vertex Docs Mobile • Certified Audit Trail & Recipient Authentication</p>
          </div>
        `,
      });

      const rejected = Array.isArray(info.rejected) ? info.rejected : [];
      const accepted = Array.isArray(info.accepted) ? info.accepted : [];

      if (rejected.length > 0 && accepted.length === 0) {
        return {
          delivered: false,
          status: "FAILED",
          reason: `Recipient rejected by SMTP server.`,
          signingUrl,
        };
      }

      return {
        delivered: true,
        status: "ACCEPTED",
        messageId: info.messageId,
        signingUrl,
      };
    } catch (err: any) {
      console.error("[EmailService] Failed to send signature invitation:", err.message);
      return {
        delivered: false,
        status: "FAILED",
        reason: `SMTP dispatch error: ${err.message}`,
        signingUrl,
      };
    }
  }

  /**
   * Sends a notification when a document signature request is fully executed and completed.
   */
  public static async sendSignatureCompletionEmail(
    toEmail: string,
    recipientName: string,
    documentTitle: string,
    downloadUrl: string
  ): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      if (process.env.NODE_ENV !== "test") {
        console.warn(
          `[EmailService] SMTP is not configured. Completion notification for <${toEmail}>: Document "${documentTitle}" is fully signed.`
        );
      }
      return {
        delivered: false,
        reason: "SMTP is not configured in server environment.",
      };
    }

    try {
      const port = parseInt(process.env.SMTP_PORT || "587", 10);
      const secure = process.env.SMTP_SECURE === "true" || port === 465;

      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      const fromAddress =
        process.env.EMAIL_FROM || "Vertex Docs Signatures <signatures@vertexdocs.com>";

      const info = await transporter.sendMail({
        from: fromAddress,
        to: toEmail,
        subject: `Completed: "${documentTitle}" has been fully signed`,
        text: `Hello ${recipientName},\n\nAll recipients have completed signing "${documentTitle}".\n\nYou can download the completed document and audit certificate here:\n${downloadUrl}\n\nVertex Docs Mobile`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 540px; margin: 0 auto; padding: 24px; border: 1px solid #E2E8F0; border-radius: 12px; background: #ffffff;">
            <div style="text-align: center; margin-bottom: 24px;">
              <h2 style="color: #10B981; margin: 0; font-size: 24px; font-weight: 800;">Document Fully Signed</h2>
              <p style="color: #64748B; font-size: 14px; margin-top: 4px;">Audit Trail & Completion Certificate Attached</p>
            </div>
            <p style="color: #1E293B; font-size: 15px; line-height: 1.5;">Hello <strong>${recipientName}</strong>,</p>
            <p style="color: #1E293B; font-size: 15px; line-height: 1.5;">Great news! All participants have successfully signed <strong>"${documentTitle}"</strong>.</p>
            <div style="text-align: center; margin: 30px 0;">
              <a href="${downloadUrl}" style="background-color: #10B981; color: #ffffff; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 15px; text-decoration: none; display: inline-block;">Download Completed PDF</a>
            </div>
            <hr style="border: none; border-top: 1px solid #E2E8F0; margin: 24px 0;" />
            <p style="color: #94A3B8; font-size: 12px; text-align: center; margin: 0;">Vertex Docs Mobile • Immutable Audit Trail</p>
          </div>
        `,
      });

      return {
        delivered: true,
        messageId: info.messageId,
      };
    } catch (err: any) {
      console.error("[EmailService] Failed to send completion email:", err.message);
      return {
        delivered: false,
        reason: `SMTP dispatch error: ${err.message}`,
      };
    }
  }
}
