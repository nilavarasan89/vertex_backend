-- Additive migration for PostgreSQL-backed single-use Admin SSE tickets
CREATE TABLE IF NOT EXISTS "admin_sse_tickets" (
    "id" TEXT NOT NULL,
    "ticket_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "effective_permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_sse_tickets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "admin_sse_tickets_ticket_hash_key" ON "admin_sse_tickets"("ticket_hash");
CREATE INDEX IF NOT EXISTS "admin_sse_tickets_expires_at_idx" ON "admin_sse_tickets"("expires_at");
CREATE INDEX IF NOT EXISTS "admin_sse_tickets_user_id_idx" ON "admin_sse_tickets"("user_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'admin_sse_tickets_user_id_fkey'
    ) THEN
        ALTER TABLE "admin_sse_tickets"
            ADD CONSTRAINT "admin_sse_tickets_user_id_fkey"
            FOREIGN KEY ("user_id") REFERENCES "users"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
