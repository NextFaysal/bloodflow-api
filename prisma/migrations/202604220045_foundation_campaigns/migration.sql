-- CreateEnum
CREATE TYPE "FoundationCampaignStatus" AS ENUM ('DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "FoundationCampaign" (
  "id" TEXT NOT NULL,
  "foundationId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "targetUnits" INTEGER NOT NULL DEFAULT 0,
  "collectedUnits" INTEGER NOT NULL DEFAULT 0,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3),
  "status" "FoundationCampaignStatus" NOT NULL DEFAULT 'DRAFT',
  "isPublic" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FoundationCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FoundationCampaign_foundationId_status_createdAt_idx" ON "FoundationCampaign"("foundationId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "FoundationCampaign"
ADD CONSTRAINT "FoundationCampaign_foundationId_fkey"
FOREIGN KEY ("foundationId") REFERENCES "Foundation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationCampaign"
ADD CONSTRAINT "FoundationCampaign_creatorId_fkey"
FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
