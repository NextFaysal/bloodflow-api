-- AlterTable: Add bKash payment gateway fields to FinancialDonation
ALTER TABLE "FinancialDonation" ADD COLUMN "bkashPaymentId" TEXT;
ALTER TABLE "FinancialDonation" ADD COLUMN "bkashAgreementId" TEXT;
ALTER TABLE "FinancialDonation" ADD COLUMN "bkashPayerRef" TEXT;
ALTER TABLE "FinancialDonation" ADD COLUMN "bkashPayerPhone" TEXT;
ALTER TABLE "FinancialDonation" ADD COLUMN "gatewayMetadata" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "FinancialDonation_bkashPaymentId_key" ON "FinancialDonation"("bkashPaymentId");
CREATE INDEX "FinancialDonation_bkashPaymentId_idx" ON "FinancialDonation"("bkashPaymentId");
CREATE INDEX "FinancialDonation_status_method_idx" ON "FinancialDonation"("status", "method");
