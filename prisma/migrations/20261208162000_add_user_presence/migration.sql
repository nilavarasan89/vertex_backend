-- Additive migration for real-time online/offline user presence tracking
CREATE TABLE IF NOT EXISTS "user_presences" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ONLINE',
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_presences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_presences_user_id_key" ON "user_presences"("user_id");
CREATE INDEX IF NOT EXISTS "user_presences_last_seen_at_idx" ON "user_presences"("last_seen_at");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'user_presences_user_id_fkey'
    ) THEN
        ALTER TABLE "user_presences"
            ADD CONSTRAINT "user_presences_user_id_fkey"
            FOREIGN KEY ("user_id") REFERENCES "users"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
