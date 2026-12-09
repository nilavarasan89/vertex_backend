import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";

export interface SseTicketRecord {
  userId: string;
  email: string;
  role: string;
  effectivePermissions: string[];
}

export interface SseTicketStore {
  purgeExpired(): Promise<void>;
  insertTicket(
    id: string,
    ticketHash: string,
    record: SseTicketRecord,
    ttlSeconds: number
  ): Promise<void>;
  consumeByHash(ticketHash: string): Promise<SseTicketRecord | null>;
}

/**
 * Shared PostgreSQL-backed store using database time (NOW()) and atomic
 * DELETE ... RETURNING to guarantee single-use semantics across all instances.
 */
class PostgresSseTicketStore implements SseTicketStore {
  public async purgeExpired(): Promise<void> {
    await prisma.$executeRaw`
      DELETE FROM "admin_sse_tickets"
      WHERE "expires_at" <= NOW()
    `;
  }

  public async insertTicket(
    id: string,
    ticketHash: string,
    record: SseTicketRecord,
    ttlSeconds: number
  ): Promise<void> {
    await prisma.$executeRaw`
      INSERT INTO "admin_sse_tickets" (
        "id",
        "ticket_hash",
        "user_id",
        "email",
        "role",
        "effective_permissions",
        "expires_at",
        "created_at"
      )
      VALUES (
        ${id},
        ${ticketHash},
        ${record.userId},
        ${record.email},
        ${record.role},
        ${record.effectivePermissions}::text[],
        NOW() + make_interval(secs => ${ttlSeconds}),
        NOW()
      )
    `;
  }

  public async consumeByHash(ticketHash: string): Promise<SseTicketRecord | null> {
    const rows = await prisma.$queryRaw<
      Array<{
        userId: string;
        email: string;
        role: string;
        effectivePermissions: string[];
      }>
    >`
      DELETE FROM "admin_sse_tickets"
      WHERE "ticket_hash" = ${ticketHash}
        AND "expires_at" > NOW()
      RETURNING
        "user_id" AS "userId",
        "email",
        "role",
        "effective_permissions" AS "effectivePermissions"
    `;

    if (!rows || rows.length === 0) {
      return null;
    }
    return rows[0];
  }
}

/**
 * Shared PostgreSQL-backed single-use ticket service for Admin SSE streams.
 * - Stores only SHA-256 hashes of random 32-byte tickets.
 * - Uses PostgreSQL NOW() for expiry validation and atomic DELETE ... RETURNING.
 */
export class SseTicketService {
  private static readonly DEFAULT_TTL_MS = 30_000;
  private static store: SseTicketStore = new PostgresSseTicketStore();

  public static setStoreForTesting(customStore: SseTicketStore): void {
    SseTicketService.store = customStore;
  }

  public static resetStoreForTesting(): void {
    SseTicketService.store = new PostgresSseTicketStore();
  }

  public static hashTicket(rawTicket: string): string {
    return crypto.createHash("sha256").update(rawTicket).digest("hex");
  }

  public static async issueTicket(
    params: SseTicketRecord,
    ttlMs = SseTicketService.DEFAULT_TTL_MS
  ): Promise<{ ticket: string; expiresInSeconds: number }> {
    const safeTtlMs = Math.max(1000, Math.min(ttlMs, 120_000));
    const expiresInSeconds = Math.ceil(safeTtlMs / 1000);
    const ticket = crypto.randomBytes(32).toString("hex");
    const ticketHash = SseTicketService.hashTicket(ticket);
    const id = crypto.randomUUID();

    try {
      await SseTicketService.store.purgeExpired().catch(() => {});
      await SseTicketService.store.insertTicket(id, ticketHash, params, expiresInSeconds);
      return { ticket, expiresInSeconds };
    } catch {
      throw new AppError(
        503,
        "ServiceUnavailable",
        "Unable to issue SSE stream ticket due to a temporary storage error"
      );
    }
  }

  /**
   * Atomically consumes a ticket on first use. Returns null if missing,
   * already used, expired, or if a database error occurs.
   */
  public static async consumeTicket(
    ticket: string | undefined | null
  ): Promise<SseTicketRecord | null> {
    if (!ticket || typeof ticket !== "string") {
      return null;
    }
    const trimmed = ticket.trim();
    if (!/^[a-f0-9]{64}$/i.test(trimmed)) {
      return null;
    }

    const ticketHash = SseTicketService.hashTicket(trimmed);
    try {
      return await SseTicketService.store.consumeByHash(ticketHash);
    } catch {
      return null;
    }
  }
}
