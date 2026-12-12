export type CanonicalAdminRole =
  | "SUPER_ADMIN"
  | "OPERATIONS_ADMIN"
  | "FINANCE_ADMIN"
  | "SUPPORT_ADMIN";

export type AdminPermission =
  | "DASHBOARD_VIEW"
  | "USERS_VIEW"
  | "USERS_MANAGE"
  | "ROLES_VIEW"
  | "ROLES_MANAGE"
  | "SUBSCRIPTIONS_VIEW"
  | "SUBSCRIPTIONS_MANAGE"
  | "PAYMENTS_VIEW"
  | "PAYMENTS_REFUND"
  | "AI_VIEW"
  | "AI_MANAGE"
  | "DOCUMENTS_VIEW"
  | "STORAGE_VIEW"
  | "NOTIFICATIONS_VIEW"
  | "NOTIFICATIONS_MANAGE"
  | "SUPPORT_VIEW"
  | "SUPPORT_MANAGE"
  | "SYSTEM_HEALTH_VIEW"
  | "AUDIT_LOGS_VIEW"
  | "SETTINGS_SELF_MANAGE"
  | "SETTINGS_SYSTEM_MANAGE";

export const ALL_ADMIN_PERMISSIONS: readonly AdminPermission[] = [
  "DASHBOARD_VIEW",
  "USERS_VIEW",
  "USERS_MANAGE",
  "ROLES_VIEW",
  "ROLES_MANAGE",
  "SUBSCRIPTIONS_VIEW",
  "SUBSCRIPTIONS_MANAGE",
  "PAYMENTS_VIEW",
  "PAYMENTS_REFUND",
  "AI_VIEW",
  "AI_MANAGE",
  "DOCUMENTS_VIEW",
  "STORAGE_VIEW",
  "NOTIFICATIONS_VIEW",
  "NOTIFICATIONS_MANAGE",
  "SUPPORT_VIEW",
  "SUPPORT_MANAGE",
  "SYSTEM_HEALTH_VIEW",
  "AUDIT_LOGS_VIEW",
  "SETTINGS_SELF_MANAGE",
  "SETTINGS_SYSTEM_MANAGE",
] as const;

export const ROLE_PERMISSION_MATRIX: Record<CanonicalAdminRole, readonly AdminPermission[]> = {
  SUPER_ADMIN: ALL_ADMIN_PERMISSIONS,
  OPERATIONS_ADMIN: [
    "DASHBOARD_VIEW",
    "USERS_VIEW",
    "USERS_MANAGE",
    "AI_VIEW",
    "AI_MANAGE",
    "DOCUMENTS_VIEW",
    "STORAGE_VIEW",
    "NOTIFICATIONS_VIEW",
    "NOTIFICATIONS_MANAGE",
    "SYSTEM_HEALTH_VIEW",
    "AUDIT_LOGS_VIEW",
    "SETTINGS_SELF_MANAGE",
  ],
  FINANCE_ADMIN: [
    "DASHBOARD_VIEW",
    "SUBSCRIPTIONS_VIEW",
    "SUBSCRIPTIONS_MANAGE",
    "PAYMENTS_VIEW",
    "PAYMENTS_REFUND",
    "AUDIT_LOGS_VIEW",
    "SETTINGS_SELF_MANAGE",
  ],
  SUPPORT_ADMIN: [
    "DASHBOARD_VIEW",
    "USERS_VIEW",
    "SUPPORT_VIEW",
    "SUPPORT_MANAGE",
    "NOTIFICATIONS_VIEW",
    "SYSTEM_HEALTH_VIEW",
    "SETTINGS_SELF_MANAGE",
  ],
};

export interface RoleDefinition {
  role: CanonicalAdminRole;
  label: string;
  description: string;
  permissions: readonly AdminPermission[];
}

export const ADMIN_ROLE_DEFINITIONS: readonly RoleDefinition[] = [
  {
    role: "SUPER_ADMIN",
    label: "Super Administrator",
    description:
      "Full system permissions including administrator accounts, roles, users, finance, AI, storage, and security settings.",
    permissions: ROLE_PERMISSION_MATRIX.SUPER_ADMIN,
  },
  {
    role: "OPERATIONS_ADMIN",
    label: "Operations Administrator",
    description:
      "Manages users within permitted scope, document analytics, AI/storage monitoring, system health, and operational announcements.",
    permissions: ROLE_PERMISSION_MATRIX.OPERATIONS_ADMIN,
  },
  {
    role: "FINANCE_ADMIN",
    label: "Finance Administrator",
    description:
      "Views payment history, subscriptions, and revenue reports, and executes authorized Razorpay refund workflows.",
    permissions: ROLE_PERMISSION_MATRIX.FINANCE_ADMIN,
  },
  {
    role: "SUPPORT_ADMIN",
    label: "Support Administrator",
    description:
      "Views support tickets and permitted user account summaries, and responds to user complaints without payment or role privileges.",
    permissions: ROLE_PERMISSION_MATRIX.SUPPORT_ADMIN,
  },
];

/**
 * Maps legacy or canonical role strings to a CanonicalAdminRole, or null if not an admin role.
 */
export function normalizeAdminRole(role?: string | null): CanonicalAdminRole | null {
  const upper = (role || "").trim().toUpperCase();
  switch (upper) {
    case "SUPER_ADMIN":
    case "MAIN_ADMIN":
      return "SUPER_ADMIN";
    case "OPERATIONS_ADMIN":
    case "TEAM_ADMIN":
    case "ADMIN":
      return "OPERATIONS_ADMIN";
    case "FINANCE_ADMIN":
      return "FINANCE_ADMIN";
    case "SUPPORT_ADMIN":
      return "SUPPORT_ADMIN";
    default:
      return null;
  }
}

export function isAdminRole(role?: string | null): boolean {
  return normalizeAdminRole(role) !== null;
}

export function getPermissionsForRole(role?: string | null): readonly AdminPermission[] {
  const canonical = normalizeAdminRole(role);
  if (!canonical) return [];
  return ROLE_PERMISSION_MATRIX[canonical];
}

export function hasPermission(role: string | null | undefined, permission: AdminPermission): boolean {
  const perms = getPermissionsForRole(role);
  return perms.includes(permission);
}

export const ALL_ADMIN_DB_ROLES = [
  "SUPER_ADMIN",
  "MAIN_ADMIN",
  "OPERATIONS_ADMIN",
  "TEAM_ADMIN",
  "ADMIN",
  "FINANCE_ADMIN",
  "SUPPORT_ADMIN",
] as const;

export const ASSIGNABLE_ROLES = [
  "USER",
  "ADMIN",
  "SUPER_ADMIN",
  "OPERATIONS_ADMIN",
  "FINANCE_ADMIN",
  "SUPPORT_ADMIN",
] as const;

export const CREATABLE_ADMIN_ROLES = [
  "ADMIN",
  "OPERATIONS_ADMIN",
  "FINANCE_ADMIN",
  "SUPPORT_ADMIN",
] as const;

export type CreatableAdminRole = (typeof CREATABLE_ADMIN_ROLES)[number];

/**
 * Resolves effective admin permissions for a user.
 * - SUPER_ADMIN always retains full permissions and cannot be restricted/escalated.
 * - Other admin roles start from their role baseline and, if useCustomPermissions is true,
 *   are strictly restricted to the intersection of role baseline and customPermissions.
 */
export function resolveEffectivePermissions(
  role?: string | null,
  useCustomPermissions?: boolean | null,
  customPermissions?: readonly string[] | null
): readonly AdminPermission[] {
  const canonical = normalizeAdminRole(role);
  if (!canonical) return [];
  const baseline = ROLE_PERMISSION_MATRIX[canonical];
  if (canonical === "SUPER_ADMIN") return baseline;
  if (!useCustomPermissions) return baseline;

  const allowlist = new Set(
    (customPermissions || []).map((p) => String(p).trim().toUpperCase())
  );
  return baseline.filter((p) => allowlist.has(p));
}

export function validateRestrictedPermissions(
  role: string,
  requestedPermissions: readonly string[]
): {
  valid: boolean;
  invalidPermissions: string[];
  exceedingPermissions: string[];
  sanitized: AdminPermission[];
} {
  const canonical = normalizeAdminRole(role);
  if (!canonical || canonical === "SUPER_ADMIN") {
    return {
      valid: false,
      invalidPermissions: [],
      exceedingPermissions: [],
      sanitized: [],
    };
  }

  const allSet = new Set<string>(ALL_ADMIN_PERMISSIONS);
  const roleSet = new Set<string>(ROLE_PERMISSION_MATRIX[canonical]);
  const invalidPermissions: string[] = [];
  const exceedingPermissions: string[] = [];
  const sanitizedSet = new Set<AdminPermission>();

  for (const raw of requestedPermissions) {
    const perm = String(raw).trim().toUpperCase();
    if (!allSet.has(perm)) {
      invalidPermissions.push(raw);
    } else if (!roleSet.has(perm)) {
      exceedingPermissions.push(perm);
    } else {
      sanitizedSet.add(perm as AdminPermission);
    }
  }

  return {
    valid: invalidPermissions.length === 0 && exceedingPermissions.length === 0,
    invalidPermissions,
    exceedingPermissions,
    sanitized: Array.from(sanitizedSet),
  };
}
