import { Request, Response, NextFunction } from "express";
import { verifyAccessToken } from "../utils/token";
import { prisma } from "../lib/prisma";
import { resolveEffectivePermissions } from "../config/admin-rbac";

export async function authenticateToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  let token: string | undefined;

  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.substring(7).trim();
  } else if (typeof req.query.token === "string" && req.query.token.trim().length > 0) {
    token = req.query.token.trim();
  }

  if (!token) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Authentication token required",
    });
    return;
  }

  try {
    const payload = verifyAccessToken(token);

    // Verify user exists and is active in database
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        useCustomPermissions: true,
        customPermissions: true,
      },
    });

    if (!user || !user.isActive) {
      res.status(401).json({
        error: "Unauthorized",
        message: "User account is invalid or deactivated",
      });
      return;
    }

    // Attach verified identity and DB-resolved effective permissions
    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      effectivePermissions: [
        ...resolveEffectivePermissions(
          user.role,
          user.useCustomPermissions,
          user.customPermissions
        ),
      ],
    };

    next();
  } catch (err: any) {
    res.status(401).json({
      error: "Unauthorized",
      message: "Invalid or expired access token",
    });
  }
}
