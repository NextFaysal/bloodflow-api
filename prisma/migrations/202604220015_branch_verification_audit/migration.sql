-- CreateTable
CREATE TABLE "BranchVerificationAudit" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "actorId" TEXT,
  "fromStatus" "BranchVerificationStatus",
  "toStatus" "BranchVerificationStatus" NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BranchVerificationAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BranchVerificationAudit_branchId_createdAt_idx" ON "BranchVerificationAudit"("branchId", "createdAt");

-- CreateIndex
CREATE INDEX "BranchVerificationAudit_actorId_createdAt_idx" ON "BranchVerificationAudit"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "BranchVerificationAudit"
ADD CONSTRAINT "BranchVerificationAudit_branchId_fkey"
FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchVerificationAudit"
ADD CONSTRAINT "BranchVerificationAudit_actorId_fkey"
FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
