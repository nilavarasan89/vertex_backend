import crypto from "crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/environment";
import { JwtAccessPayload } from "../types/auth.types";

/**
 * Signs a short-lived JWT access token containing the authenticated user's identity.
 */
export function signAccessToken(payload: { id: string; email: string; role: string }): string {
  const jwtPayload: JwtAccessPayload = {
    sub: payload.id,
    email: payload.email,
    role: payload.role,
  };

  return jwt.sign(jwtPayload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRATION as jwt.SignOptions["expiresIn"],
  });
}

/**
 * Verifies the signature and expiration of an incoming access token.
 */
export function verifyAccessToken(token: string): JwtAccessPayload {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as JwtAccessPayload;
}

/**
 * Generates an opaque, cryptographically secure 40-byte random hex string.
 */
export function generateRefreshTokenString(): string {
  return crypto.randomBytes(40).toString("hex");
}

/**
 * Produces a SHA-256 cryptographic hash of a refresh token for database storage and lookup.
 */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Calculates the refresh token expiration timestamp (7 days from now).
 */
export function getRefreshTokenExpiresAt(): Date {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
}
