import { PrismaClient } from "@prisma/client";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const prisma = new PrismaClient();

async function verifyConnection() {
  console.log("[Verification] Checking PostgreSQL database connection...");
  try {
    const result = await prisma.$queryRaw<Array<{ user: string; db: string }>>`
      SELECT current_user AS "user", current_database() AS "db"
    `;

    if (!result || result.length === 0) {
      throw new Error("No database information returned from query.");
    }

    const { user, db } = result[0];
    console.log(`[Verification] Connected successfully!`);
    console.log(`[Verification] Connected User: ${user}`);
    console.log(`[Verification] Connected Database: ${db}`);

    if (db !== "vertex_docs_db") {
      throw new Error(`SAFETY CHECK FAILED: Connected to unexpected database "${db}". Expected "vertex_docs_db".`);
    }

    if (user !== "vertex_docs_app") {
      console.warn(`[Warning] Connected as "${user}", expected dedicated role "vertex_docs_app".`);
    }

    console.log("[Verification] Safety check passed: Target database confirmed as 'vertex_docs_db'.");
  } catch (error: any) {
    console.error("[Verification] Connection failed:", error.message || error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

verifyConnection();
