-- AlterTable
ALTER TABLE "users" ADD COLUMN "subscription_start_date" TIMESTAMP(3),
ADD COLUMN "subscription_end_date" TIMESTAMP(3),
ADD COLUMN "payment_provider" TEXT,
ADD COLUMN "payment_reference" TEXT;

-- CreateTable
CREATE TABLE "subscription_transactions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "plan_name" TEXT NOT NULL,
    "billing_cycle" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "order_id" TEXT NOT NULL,
    "payment_id" TEXT,
    "payment_signature" TEXT,
    "payment_provider" TEXT NOT NULL DEFAULT 'RAZORPAY',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_transactions_order_id_key" ON "subscription_transactions"("order_id");

-- CreateIndex
CREATE INDEX "subscription_transactions_user_id_idx" ON "subscription_transactions"("user_id");

-- CreateIndex
CREATE INDEX "subscription_transactions_order_id_idx" ON "subscription_transactions"("order_id");

-- CreateIndex
CREATE INDEX "subscription_transactions_payment_id_idx" ON "subscription_transactions"("payment_id");

-- AddForeignKey
ALTER TABLE "subscription_transactions" ADD CONSTRAINT "subscription_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
