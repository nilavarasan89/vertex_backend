export interface AuthenticatedUser {
  id: string;
  email: string;
  role: string;
  effectivePermissions?: string[];
}

export interface JwtAccessPayload {
  sub: string;
  email: string;
  role: string;
}

export interface SafeUserProfile {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
  isActive: boolean;
  adminPermissions?: string[];
  avatarUrl?: string | null;
  preferences?: any;
  storagePlan: string;
  subscriptionStatus: string;
  subscriptionExpiresAt: Date | null;
  storageQuotaBytes: number;
  storageUsedBytes: number;
  hasCloudAccess: boolean;
  termsAcceptedAt?: Date | null;
  termsVersion?: string | null;
  privacyNoticeAckAt?: Date | null;
  privacyPolicyVersion?: string | null;
  cloudAiConsent?: boolean;
  cloudAiConsentAt?: Date | null;
  marketingOptIn?: boolean;
  marketingOptInAt?: Date | null;
  createdAt: Date;
  updatedAt?: Date;
}

export interface AuthTokensResponse {
  accessToken: string;
  refreshToken: string;
}

export interface LoginResponse extends AuthTokensResponse {
  message: string;
  user: {
    id: string;
    email: string;
    fullName: string | null;
    role: string;
    adminPermissions?: string[];
    storagePlan: string;
    subscriptionStatus: string;
    hasCloudAccess: boolean;
    avatarUrl?: string | null;
  };
}

export interface GoogleAuthResponse extends AuthTokensResponse {
  message: string;
  user: {
    id: string;
    email: string;
    fullName: string | null;
    role: string;
    storagePlan: string;
    subscriptionStatus: string;
    hasCloudAccess: boolean;
    avatarUrl?: string | null;
    termsAcceptedAt?: Date | null;
    privacyNoticeAckAt?: Date | null;
    cloudAiConsent?: boolean;
    marketingOptIn?: boolean;
    createdAt: Date;
  };
}

export interface RegisterResponse {
  message: string;
  accessToken?: string;
  refreshToken?: string;
  user: {
    id: string;
    email: string;
    fullName: string | null;
    role: string;
    storagePlan: string;
    subscriptionStatus: string;
    hasCloudAccess: boolean;
    termsAcceptedAt?: Date | null;
    privacyNoticeAckAt?: Date | null;
    cloudAiConsent?: boolean;
    marketingOptIn?: boolean;
    createdAt: Date;
  };
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
