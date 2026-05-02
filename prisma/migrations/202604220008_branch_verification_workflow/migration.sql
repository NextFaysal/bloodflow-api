CREATE TYPE "BranchVerificationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "Branch"
  ADD COLUMN "verificationStatus" "BranchVerificationStatus" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "reviewedBy" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "verificationNote" TEXT;

ALTER TABLE "Branch"
  ADD CONSTRAINT "Branch_reviewedBy_fkey"
  FOREIGN KEY ("reviewedBy") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Branch_verificationStatus_createdAt_idx"
  ON "Branch"("verificationStatus", "createdAt");
