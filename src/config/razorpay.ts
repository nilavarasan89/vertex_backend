import Razorpay from "razorpay";
import { env } from "./environment";

/**
 * Razorpay Payment Gateway Configuration and Instance Provider.
 * Allows safe initialization in test/dev modes even before live/test credentials are populated.
 */

export const razorpayConfig = {
  get keyId(): string {
    return (process.env.RAZORPAY_KEY_ID || env.RAZORPAY_KEY_ID || "").trim();
  },
  get keySecret(): string {
    return (process.env.RAZORPAY_KEY_SECRET || env.RAZORPAY_KEY_SECRET || "").trim();
  },
  get webhookSecret(): string {
    return (process.env.RAZORPAY_WEBHOOK_SECRET || env.RAZORPAY_WEBHOOK_SECRET || "").trim();
  },
  get isConfigured(): boolean {
    return Boolean(this.keyId && this.keySecret);
  },
};

let razorpayInstance: Razorpay | null = null;

/**
 * Returns the singleton Razorpay SDK instance if keys are configured, or null otherwise.
 */
export function getRazorpayInstance(): Razorpay | null {
  if (!razorpayConfig.isConfigured) {
    return null;
  }

  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: razorpayConfig.keyId,
      key_secret: razorpayConfig.keySecret,
    });
  }

  return razorpayInstance;
}

/**
 * Helper to check whether Razorpay is configured.
 */
export function isRazorpayConfigured(): boolean {
  return razorpayConfig.isConfigured;
}
