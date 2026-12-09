import { execSync } from "child_process";
import { app } from "./app";
import { env } from "./config/environment";
import { prisma } from "./lib/prisma";

/**
 * Executes pending database migrations before the server accepts traffic.
 * This ensures all relational tables (users, documents, refresh_tokens, etc.)
 * are in place across cold starts, automated deployments, and restarts.
 */
function runDatabaseMigrations(): void {
  try {
    console.log("[Vertex Docs Backend] Running database migrations (npx prisma migrate deploy)...");
    const output = execSync("npx prisma migrate deploy", {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 120000,
    });
    console.log("[Vertex Docs Backend] Database migrations result:\n" + output.trim());
  } catch (error: any) {
    console.error("[Vertex Docs Backend] Migration execution note:", error.message);
    if (error.stdout) console.log("[Vertex Docs Backend] Migration stdout:", error.stdout.toString().trim());
    if (error.stderr) console.error("[Vertex Docs Backend] Migration stderr:", error.stderr.toString().trim());
  }
}

// Ensure database schema is migrated before binding HTTP listeners
runDatabaseMigrations();

const server = app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`[Vertex Docs Backend] Server listening on http://0.0.0.0:${env.PORT}`);
  console.log(`[Vertex Docs Backend] Health check: http://localhost:${env.PORT}/api/health`);
  console.log(`[Vertex Docs Backend] Environment: ${env.NODE_ENV}`);
});

let isShuttingDown = false;

const gracefulShutdown = async (signal: string) => {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`\n[Vertex Docs Backend] Received ${signal}. Closing server gracefully...`);

  // Stop accepting new connections
  server.close(async () => {
    console.log("[Vertex Docs Backend] HTTP server closed.");
    try {
      await prisma.$disconnect();
      console.log("[Vertex Docs Backend] Database connection pool closed.");
    } catch (e) {
      console.error("[Vertex Docs Backend] Error disconnecting Prisma:", e);
    }
    process.exit(0);
  });

  // Force termination if graceful drain exceeds 10 seconds
  setTimeout(() => {
    console.error("[Vertex Docs Backend] Could not close connections in time, forcefully shutting down");
    process.exit(1);
  }, 10000).unref();
};

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
