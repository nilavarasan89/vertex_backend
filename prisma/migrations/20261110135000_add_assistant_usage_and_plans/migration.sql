-- CreateTable
CREATE TABLE "assistant_daily_usages" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "messages_count" INTEGER NOT NULL DEFAULT 0,
    "voice_seconds" INTEGER NOT NULL DEFAULT 0,
    "recommendations_count" INTEGER NOT NULL DEFAULT 0,
    "summaries_count" INTEGER NOT NULL DEFAULT 0,
    "workflows_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_daily_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "units" INTEGER NOT NULL DEFAULT 1,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "billing_cycle" TEXT NOT NULL,
    "duration_days" INTEGER NOT NULL,
    "storage_quota_bytes" BIGINT NOT NULL,
    "daily_message_limit" INTEGER NOT NULL,
    "daily_voice_minutes" INTEGER NOT NULL,
    "daily_recommendations" INTEGER NOT NULL,
    "daily_summaries" INTEGER NOT NULL,
    "daily_workflows" INTEGER NOT NULL,
    "chat_history_days" INTEGER NOT NULL DEFAULT 7,
    "features" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_daily_usages_user_id_idx" ON "assistant_daily_usages"("user_id");

-- CreateIndex
CREATE INDEX "assistant_daily_usages_date_idx" ON "assistant_daily_usages"("date");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_daily_usages_user_id_date_key" ON "assistant_daily_usages"("user_id", "date");

-- CreateIndex
CREATE INDEX "usage_events_user_id_idx" ON "usage_events"("user_id");

-- CreateIndex
CREATE INDEX "usage_events_event_type_idx" ON "usage_events"("event_type");

-- CreateIndex
CREATE INDEX "usage_events_created_at_idx" ON "usage_events"("created_at");

-- AddForeignKey
ALTER TABLE "assistant_daily_usages" ADD CONSTRAINT "assistant_daily_usages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
