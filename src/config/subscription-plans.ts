export interface SubscriptionPlanConfig {
  id: string;
  name: string;
  description: string;
  price: number; // in INR rupees
  pricePaise: number; // in paise for payment gateways (₹1 = 100 paise)
  currency: string;
  billingCycle: "FOREVER" | "MONTHLY" | "YEARLY";
  durationDays: number;
  storageQuotaBytes: number; // 5 GB = 5 * 1024 * 1024 * 1024 = 5368709120
  storageQuotaLabel: string;
  dailyMessageLimit: number;
  dailyVoiceMinutes: number;
  dailyRecommendations: number;
  dailySummaries: number;
  dailyWorkflows: number;
  chatHistoryDays: number; // -1 for unlimited
  popular?: boolean;
  savingsBadge?: string;
  features: string[];
}

export const SUBSCRIPTION_PLANS: Record<string, SubscriptionPlanConfig> = {
  FREE: {
    id: "FREE",
    name: "Free",
    description: "Essential local device storage and document tools",
    price: 0,
    pricePaise: 0,
    currency: "INR",
    billingCycle: "FOREVER",
    durationDays: 0,
    storageQuotaBytes: 0,
    storageQuotaLabel: "Local Only",
    dailyMessageLimit: 20,
    dailyVoiceMinutes: 5,
    dailyRecommendations: 20,
    dailySummaries: 3,
    dailyWorkflows: 2,
    chatHistoryDays: 7,
    features: [
      "Local Vault Storage only",
      "20 AI messages per day",
      "5 minutes of voice input per day",
      "20 feature recommendations per day",
      "3 AI document summaries per day",
      "2 multi-step workflows per day",
      "7-day chat history",
      "Create and edit Word documents",
      "Local PDF and document management",
    ],
  },
  PRO_MONTHLY: {
    id: "PRO_MONTHLY",
    name: "Pro Monthly",
    description: "Full cloud vault sync, priority AI agent access, and voice recognition",
    price: 49,
    pricePaise: 4900,
    currency: "INR",
    billingCycle: "MONTHLY",
    durationDays: 30,
    storageQuotaBytes: 5 * 1024 * 1024 * 1024, // 5,368,709,120 bytes (5 GB)
    storageQuotaLabel: "5 GB Cloud Vault",
    dailyMessageLimit: 200,
    dailyVoiceMinutes: 60,
    dailyRecommendations: 200,
    dailySummaries: 50,
    dailyWorkflows: 30,
    chatHistoryDays: -1,
    popular: false,
    features: [
      "5 GB Cloud Vault Storage",
      "200 AI messages per day",
      "60 minutes of voice input per day",
      "200 feature recommendations per day",
      "50 AI document summaries per day",
      "30 multi-step workflows per day",
      "Unlimited AI chat history",
      "Cloud backup and synchronization across devices",
      "Priority AI agent processing",
      "Priority customer support",
    ],
  },
  PRO_YEARLY: {
    id: "PRO_YEARLY",
    name: "Pro Yearly",
    description: "Maximum savings with 12 months of cloud vault and unlimited AI access",
    price: 499,
    pricePaise: 49900,
    currency: "INR",
    billingCycle: "YEARLY",
    durationDays: 365,
    storageQuotaBytes: 5 * 1024 * 1024 * 1024, // 5,368,709,120 bytes (5 GB)
    storageQuotaLabel: "5 GB Cloud Vault",
    dailyMessageLimit: 200,
    dailyVoiceMinutes: 60,
    dailyRecommendations: 200,
    dailySummaries: 50,
    dailyWorkflows: 30,
    chatHistoryDays: -1,
    popular: true,
    savingsBadge: "Save 15%",
    features: [
      "5 GB Cloud Vault Storage",
      "All Pro Monthly features included",
      "Annual billing (Best value: ₹499/year)",
      "200 AI messages per day",
      "60 minutes of voice input per day",
      "200 feature recommendations per day",
      "50 AI document summaries per day",
      "30 multi-step workflows per day",
      "Unlimited AI chat history",
      "Cloud backup and multi-device sync",
      "Priority customer support",
    ],
  },
};
