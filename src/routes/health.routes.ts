import { Router, Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { S3Service } from "../services/s3.service";

export const healthRouter = Router();

/**
 * 1. GET /api/health
 * Public health endpoint reporting high-level operational status and safe telemetry.
 * Safe fields only: connection status, migration readiness, applied migration count.
 * Does NOT expose database hostname, database name, table names, or internal infrastructure details.
 */
healthRouter.get("/", async (_req: Request, res: Response) => {
  let dbStatus = "unknown";
  let dbLatencyMs = -1;
  let migrationsApplied = 0;
  let hasCoreTables = false;
  let totalPublicTables = 0;
  const startDb = Date.now();

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = "connected";
    dbLatencyMs = Date.now() - startDb;

    // Inspect existing public tables
    const tableRows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public'
    `;
    totalPublicTables = tableRows.length;
    const foundSet = new Set(tableRows.map((r) => r.table_name));

    // Core tables required for service operation
    hasCoreTables = foundSet.has("users") && foundSet.has("documents") && foundSet.has("refresh_tokens");

    // Inspect applied migrations count
    if (foundSet.has("_prisma_migrations")) {
      const migrationRows = await prisma.$queryRaw<Array<{ migration_name: string }>>`
        SELECT migration_name 
        FROM "_prisma_migrations" 
        WHERE finished_at IS NOT NULL
      `;
      migrationsApplied = migrationRows.length;
    }
  } catch (error: any) {
    dbStatus = "disconnected";
    console.error("[Health Check] Database probe failed:", error.message);
  }

  // Detailed diagnostics logged server-side only
  if (dbStatus !== "connected" || !hasCoreTables) {
    console.warn(
      `[Health Check] Server-side telemetry: dbStatus=${dbStatus}, latencyMs=${dbLatencyMs}, coreTablesReady=${hasCoreTables}, totalTables=${totalPublicTables}, migrationsApplied=${migrationsApplied}`
    );
  }

  const isHealthy = dbStatus === "connected" && hasCoreTables;

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? "healthy" : dbStatus === "connected" ? "unmigrated" : "degraded",
    service: "vertex-docs-backend",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    database: dbStatus,
    databaseReady: hasCoreTables,
    migrationsApplied,
    cloudStorage: S3Service.getStatus(),
  });
});

/**
 * 2. GET /api/health/live
 * Shallow liveness probe for container orchestrators.
 */
healthRouter.get("/live", (_req: Request, res: Response) => {
  res.status(200).json({ status: "alive", timestamp: new Date().toISOString() });
});

/**
 * 3. GET /api/health/ready
 * Deep readiness probe confirming database connectivity and required tables exist.
 * Returns HTTP 200 if connected and all required tables exist.
 * Returns HTTP 503 if database is disconnected or required tables are missing.
 */
healthRouter.get("/ready", async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    const requiredTables = ["users", "documents", "refresh_tokens"];
    const foundRows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND table_name IN ('users', 'documents', 'refresh_tokens')
    `;

    const foundSet = new Set(foundRows.map((r) => r.table_name));
    const allRequiredExist = requiredTables.every((t) => foundSet.has(t));

    if (!allRequiredExist) {
      console.warn(
        `[Health Check] /ready failed: Required tables missing. Found: ${Array.from(foundSet).join(", ") || "none"}`
      );
      return res.status(503).json({
        status: "unready",
        database: "connected",
        ready: false,
        timestamp: new Date().toISOString(),
      });
    }

    return res.status(200).json({
      status: "ready",
      database: "connected",
      ready: true,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("[Health Check] /ready exception:", error.message);
    return res.status(503).json({
      status: "unready",
      database: "disconnected",
      ready: false,
      timestamp: new Date().toISOString(),
    });
  }
});
