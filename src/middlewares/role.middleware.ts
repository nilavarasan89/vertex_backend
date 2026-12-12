import { Request, Response, NextFunction } from "express";
import {
  AdminPermission,
  hasPermission,
  isAdminRole,
  normalizeAdminRole,
} from "../config/admin-rbac";
import { AdminAuditService } from "../services/admin-audit.service";

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const user = req.user;
  if (!user) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Authentication required",
    });
    return;
  }

  if (!isAdminRole(user.role)) {
    void AdminAuditService.log({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role || "USER",
      action: "ADMIN_ACCESS_DENIED",
      targetType: "ROUTE",
      targetId: req.originalUrl,
      result: "DENIED",
      ipAddress: req.ip,
      userAgent: req.get("user-agent"),
    });

    res.status(403).json({
      error: "Forbidden",
      message: "Administrator privileges required to access this resource",
    });
    return;
  }

  next();
}

export function requireMainAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const user = req.user;
  if (!user) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Authentication required",
    });
    return;
  }

  if (normalizeAdminRole(user.role) !== "SUPER_ADMIN") {
    void AdminAuditService.log({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role || "USER",
      action: "SUPER_ADMIN_ACCESS_DENIED",
      targetType: "ROUTE",
      targetId: req.originalUrl,
      result: "DENIED",
      ipAddress: req.ip,
      userAgent: req.get("user-agent"),
    });

    res.status(403).json({
      error: "Forbidden",
      message: "Super Administrator privileges required",
    });
    return;
  }

  next();
}

export const requireSuperAdmin = requireMainAdmin;

export function requireRole(...allowedRoles: string[]) {
  const normalizedAllowed = new Set(allowedRoles.map((r) => r.trim().toUpperCase()));

  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Authentication required",
      });
      return;
    }

    const rawRole = (user.role || "USER").trim().toUpperCase();
    const canonical = normalizeAdminRole(rawRole);
    const hasMatch =
      normalizedAllowed.has(rawRole) ||
      (canonical !== null && normalizedAllowed.has(canonical)) ||
      (normalizedAllowed.has("ADMIN") && canonical !== null && canonical !== "SUPER_ADMIN");

    if (!hasMatch) {
      void AdminAuditService.log({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role || "USER",
        action: "ROLE_ACCESS_DENIED",
        targetType: "ROUTE",
        targetId: req.originalUrl,
        result: "DENIED",
        metadata: { requiredRoles: Array.from(normalizedAllowed) },
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });

      res.status(403).json({
        error: "Forbidden",
        message: "Insufficient role privileges to access this resource",
      });
      return;
    }

    next();
  };
}

export function requirePermission(permission: AdminPermission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      res.status(401).json({
        error: "Unauthorized",
        message: "Authentication required",
      });
      return;
    }

    const allowed =
      Array.isArray(user.effectivePermissions)
        ? user.effectivePermissions.includes(permission)
        : hasPermission(user.role, permission);

    if (!isAdminRole(user.role) || !allowed) {
      void AdminAuditService.log({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role || "USER",
        action: "PERMISSION_DENIED",
        targetType: "PERMISSION",
        targetId: permission,
        result: "DENIED",
        metadata: { path: req.originalUrl, method: req.method },
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      });

      res.status(403).json({
        error: "Forbidden",
        message: `Missing required permission: ${permission}`,
      });
      return;
    }

    next();
  };
}
