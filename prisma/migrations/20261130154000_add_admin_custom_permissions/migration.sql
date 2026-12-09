-- Additive migration for restricted admin permissions and admin provisioning traceability
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "use_custom_permissions" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "custom_permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "created_by_admin_id" TEXT;
