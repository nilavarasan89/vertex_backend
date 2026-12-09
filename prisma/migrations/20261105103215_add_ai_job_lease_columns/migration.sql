-- AlterTable
ALTER TABLE "ai_jobs" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "locked_at" TIMESTAMP(3),
ADD COLUMN     "locked_by" TEXT,
ADD COLUMN     "locked_until" TIMESTAMP(3),
ADD COLUMN     "max_attempts" INTEGER NOT NULL DEFAULT 3;

-- CreateIndex
CREATE INDEX "ai_jobs_locked_until_idx" ON "ai_jobs"("locked_until");
