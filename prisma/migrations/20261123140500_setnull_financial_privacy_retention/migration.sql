-- DropForeignKey
ALTER TABLE "consent_audit_logs" DROP CONSTRAINT "consent_audit_logs_user_id_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_user_id_fkey";

-- DropForeignKey
ALTER TABLE "subscription_transactions" DROP CONSTRAINT "subscription_transactions_user_id_fkey";

-- AlterTable
ALTER TABLE "consent_audit_logs" ADD COLUMN     "user_hash" TEXT,
ALTER COLUMN "user_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "anonymized_at" TIMESTAMP(3),
ADD COLUMN     "dispute_pending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_anonymized" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "user_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "subscription_transactions" ADD COLUMN     "anonymized_at" TIMESTAMP(3),
ADD COLUMN     "is_anonymized" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "user_id" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "consent_audit_logs_user_hash_idx" ON "consent_audit_logs"("user_hash");

-- CreateIndex
CREATE INDEX "payments_is_anonymized_idx" ON "payments"("is_anonymized");

-- CreateIndex
CREATE INDEX "subscription_transactions_is_anonymized_idx" ON "subscription_transactions"("is_anonymized");

-- AddForeignKey
ALTER TABLE "subscription_transactions" ADD CONSTRAINT "subscription_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_audit_logs" ADD CONSTRAINT "consent_audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
