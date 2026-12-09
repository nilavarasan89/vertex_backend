-- Additive migration for Email OTP password recovery
CREATE TABLE IF NOT EXISTS "password_reset_otps" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "normalized_email" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_otps_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "password_reset_otps_user_id_idx" ON "password_reset_otps"("user_id");
CREATE INDEX IF NOT EXISTS "password_reset_otps_normalized_email_consumed_at_created_at_idx" ON "password_reset_otps"("normalized_email", "consumed_at", "created_at");
CREATE INDEX IF NOT EXISTS "password_reset_otps_expires_at_idx" ON "password_reset_otps"("expires_at");
CREATE INDEX IF NOT EXISTS "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'password_reset_otps_user_id_fkey'
    ) THEN
        ALTER TABLE "password_reset_otps"
            ADD CONSTRAINT "password_reset_otps_user_id_fkey"
            FOREIGN KEY ("user_id") REFERENCES "users"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
