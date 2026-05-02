-- ExtendEnum
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'FoundationRole' AND e.enumlabel = 'MEMBER'
  ) THEN
    ALTER TYPE "FoundationRole" ADD VALUE 'MEMBER';
  END IF;
END $$;

-- CreateEnum
CREATE TYPE "FoundationJoinRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "FoundationJoinRequest" (
  "id" TEXT NOT NULL,
  "foundationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "FoundationJoinRequestStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FoundationJoinRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FoundationJoinRequest_foundationId_userId_key" ON "FoundationJoinRequest"("foundationId", "userId");

-- CreateIndex
CREATE INDEX "FoundationJoinRequest_foundationId_status_createdAt_idx" ON "FoundationJoinRequest"("foundationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "FoundationJoinRequest_userId_status_createdAt_idx" ON "FoundationJoinRequest"("userId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "FoundationJoinRequest"
ADD CONSTRAINT "FoundationJoinRequest_foundationId_fkey"
FOREIGN KEY ("foundationId") REFERENCES "Foundation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationJoinRequest"
ADD CONSTRAINT "FoundationJoinRequest_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationJoinRequest"
ADD CONSTRAINT "FoundationJoinRequest_reviewedBy_fkey"
FOREIGN KEY ("reviewedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
