-- AlterTable
ALTER TABLE "documents" ADD COLUMN "checksum_sha256" TEXT,
ADD COLUMN "file_extension" TEXT,
ADD COLUMN "storage_key" TEXT NOT NULL DEFAULT gen_random_uuid()::text;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "storage_plan" TEXT NOT NULL DEFAULT 'FREE',
ADD COLUMN "storage_quota_bytes" BIGINT NOT NULL DEFAULT 104857600,
ADD COLUMN "storage_used_bytes" BIGINT NOT NULL DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "documents_storage_key_key" ON "documents"("storage_key");

-- CreateIndex
CREATE INDEX "documents_storage_key_idx" ON "documents"("storage_key");
