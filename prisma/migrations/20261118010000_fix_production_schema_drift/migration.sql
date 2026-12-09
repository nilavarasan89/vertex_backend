-- Migration: 20261118010000_fix_production_schema_drift
-- Safe, additive migration addressing schema drift for users, refresh_tokens, teams, signatures, and workflows.

-- Defensive column additions for refresh_tokens (auth session tracking)
ALTER TABLE "refresh_tokens" ADD COLUMN IF NOT EXISTS "device_info" TEXT;
ALTER TABLE "refresh_tokens" ADD COLUMN IF NOT EXISTS "ip_address" TEXT;
ALTER TABLE "refresh_tokens" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Defensive column additions for users (quotas, billing, avatar, preferences)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "storage_quota_bytes" BIGINT NOT NULL DEFAULT 104857600;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "storage_used_bytes" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "subscription_end_date" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "payment_provider" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "payment_reference" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_url" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "preferences" JSONB;

-- Defensive column additions for documents
ALTER TABLE "documents" ADD COLUMN IF NOT EXISTS "file_extension" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "teams" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "owner_id" TEXT NOT NULL,
    "avatar_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "team_members" (
    "id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "team_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "team_invitations" (
    "id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "inviter_id" TEXT NOT NULL,
    "invited_id" TEXT,
    "token_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "team_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "signatures" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'My Signature',
    "signature_type" TEXT NOT NULL DEFAULT 'DRAWN',
    "storage_path" TEXT,
    "storage_key" TEXT,
    "image_data" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signatures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "workflows" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "team_id" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "steps" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "workflow_executions" (
    "id" TEXT NOT NULL,
    "workflow_id" TEXT NOT NULL,
    "triggered_by_id" TEXT NOT NULL,
    "document_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "current_step_index" INTEGER NOT NULL DEFAULT 0,
    "logs" JSONB,
    "error_message" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "workflow_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "signature_requests" (
    "id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "document_id" TEXT,
    "title" TEXT NOT NULL,
    "message" TEXT,
    "original_file_name" TEXT NOT NULL,
    "original_storage_path" TEXT NOT NULL,
    "signed_storage_path" TEXT,
    "signing_order" TEXT NOT NULL DEFAULT 'PARALLEL',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "expires_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signature_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "signature_recipients" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "order_index" INTEGER NOT NULL DEFAULT 0,
    "token_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "viewed_at" TIMESTAMP(3),
    "signed_at" TIMESTAMP(3),
    "decline_reason" TEXT,
    "signature_data" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signature_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "signature_fields" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "field_type" TEXT NOT NULL,
    "page_index" INTEGER NOT NULL,
    "normalized_x" DOUBLE PRECISION NOT NULL,
    "normalized_y" DOUBLE PRECISION NOT NULL,
    "normalized_width" DOUBLE PRECISION NOT NULL,
    "normalized_height" DOUBLE PRECISION NOT NULL,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "value" TEXT,
    "signed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signature_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "signature_audit_logs" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor_email" TEXT NOT NULL,
    "actor_name" TEXT,
    "details" TEXT,
    "ip_address" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signature_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "teams_owner_id_idx" ON "teams"("owner_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "team_members_team_id_idx" ON "team_members"("team_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "team_members_user_id_idx" ON "team_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "team_members_team_id_user_id_key" ON "team_members"("team_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "team_invitations_token_hash_key" ON "team_invitations"("token_hash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "team_invitations_team_id_idx" ON "team_invitations"("team_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "team_invitations_email_idx" ON "team_invitations"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "team_invitations_token_hash_idx" ON "team_invitations"("token_hash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "team_invitations_status_idx" ON "team_invitations"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signatures_user_id_idx" ON "signatures"("user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "workflows_user_id_idx" ON "workflows"("user_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "workflows_team_id_idx" ON "workflows"("team_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "workflow_executions_workflow_id_idx" ON "workflow_executions"("workflow_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "workflow_executions_triggered_by_id_idx" ON "workflow_executions"("triggered_by_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "workflow_executions_status_idx" ON "workflow_executions"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_requests_sender_id_idx" ON "signature_requests"("sender_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_requests_status_idx" ON "signature_requests"("status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "signature_recipients_token_hash_key" ON "signature_recipients"("token_hash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_recipients_request_id_idx" ON "signature_recipients"("request_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_recipients_email_idx" ON "signature_recipients"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_recipients_token_hash_idx" ON "signature_recipients"("token_hash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_fields_request_id_idx" ON "signature_fields"("request_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_fields_recipient_id_idx" ON "signature_fields"("recipient_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_audit_logs_request_id_idx" ON "signature_audit_logs"("request_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "signature_audit_logs_action_idx" ON "signature_audit_logs"("action");

-- AddForeignKey
ALTER TABLE "teams" DROP CONSTRAINT IF EXISTS "teams_owner_id_fkey";
ALTER TABLE "teams" ADD CONSTRAINT "teams_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_members" DROP CONSTRAINT IF EXISTS "team_members_team_id_fkey";
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_members" DROP CONSTRAINT IF EXISTS "team_members_user_id_fkey";
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" DROP CONSTRAINT IF EXISTS "team_invitations_team_id_fkey";
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" DROP CONSTRAINT IF EXISTS "team_invitations_inviter_id_fkey";
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" DROP CONSTRAINT IF EXISTS "team_invitations_invited_id_fkey";
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_id_fkey" FOREIGN KEY ("invited_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signatures" DROP CONSTRAINT IF EXISTS "signatures_user_id_fkey";
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflows" DROP CONSTRAINT IF EXISTS "workflows_user_id_fkey";
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflows" DROP CONSTRAINT IF EXISTS "workflows_team_id_fkey";
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_executions" DROP CONSTRAINT IF EXISTS "workflow_executions_workflow_id_fkey";
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_executions" DROP CONSTRAINT IF EXISTS "workflow_executions_triggered_by_id_fkey";
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_triggered_by_id_fkey" FOREIGN KEY ("triggered_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" DROP CONSTRAINT IF EXISTS "signature_requests_sender_id_fkey";
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_recipients" DROP CONSTRAINT IF EXISTS "signature_recipients_request_id_fkey";
ALTER TABLE "signature_recipients" ADD CONSTRAINT "signature_recipients_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "signature_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_fields" DROP CONSTRAINT IF EXISTS "signature_fields_request_id_fkey";
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "signature_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_fields" DROP CONSTRAINT IF EXISTS "signature_fields_recipient_id_fkey";
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "signature_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_audit_logs" DROP CONSTRAINT IF EXISTS "signature_audit_logs_request_id_fkey";
ALTER TABLE "signature_audit_logs" ADD CONSTRAINT "signature_audit_logs_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "signature_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
