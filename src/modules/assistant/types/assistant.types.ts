export type FeatureAvailability = "AVAILABLE" | "COMING_SOON" | "UNAVAILABLE";

export type FeatureCategory =
  | "organize"
  | "optimize"
  | "convert"
  | "edit"
  | "security"
  | "ai"
  | "storage"
  | "general";

export interface FeatureInputDefinition {
  name: string;
  type: "file" | "file[]" | "string" | "number" | "boolean";
  description?: string;
  mimeTypes?: string[];
  options?: string[];
  required: boolean;
}

export interface FeatureDefinition {
  id: string;
  name: string;
  category: FeatureCategory;
  description: string;
  keywords: string[];
  synonyms?: string[];
  supportedInputs: FeatureInputDefinition[];
  availabilityStatus: FeatureAvailability;
  navigationRoute: string;
  isProOnly?: boolean;
}

export interface WorkflowStepDefinition {
  stepNumber: number;
  featureId: string;
  name: string;
  navigationRoute: string;
  description: string;
  requiredInputs: FeatureInputDefinition[];
}

export interface DocumentContext {
  id?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface RecommendationResult {
  conversationId: string;
  message: string;
  detectedIntent: string;
  confidence: number;
  recommendedFeature: FeatureDefinition | null;
  alternativeFeatures: FeatureDefinition[];
  explanation: string;
  requiredInputs: FeatureInputDefinition[];
  navigationRoute: string;
  workflowSteps: WorkflowStepDefinition[];
  needsClarification: boolean;
  clarificationQuestions?: string[];
  usage?: {
    plan: string;
    dailyMessageLimit: number;
    messagesUsed: number;
    messagesRemaining: number;
    dailyVoiceMinutes: number;
    voiceMinutesUsed: number;
    voiceMinutesRemaining: number;
    resetAt: string;
    upgradeAvailable: boolean;
  };
}

export interface AssistantChatRequest {
  message: string;
  conversationId?: string;
  documentContext?: DocumentContext;
  voiceDurationSeconds?: number;
  inputType?: "text" | "voice";
  language?: string;
}

export interface AssistantFeedbackRequest {
  conversationId: string;
  messageId?: string;
  rating: number; // 1 to 5
  helpful: boolean;
  comments?: string;
}
