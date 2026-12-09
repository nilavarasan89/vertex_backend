-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "subscription_status" TEXT NOT NULL DEFAULT 'FREE';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "subscription_expires_at" TIMESTAMP(3);
