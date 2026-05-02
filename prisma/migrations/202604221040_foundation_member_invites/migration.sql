-- CreateEnum
CREATE TYPE "FoundationMemberInviteStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "FoundationMemberInvite" (
    "id" TEXT NOT NULL,
    "foundationId" TEXT NOT NULL,
    "inviterId" TEXT NOT NULL,
    "inviteeId" TEXT NOT NULL,
    "status" "FoundationMemberInviteStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FoundationMemberInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FoundationMemberInvite_foundationId_inviteeId_key" ON "FoundationMemberInvite"("foundationId", "inviteeId");

-- CreateIndex
CREATE INDEX "FoundationMemberInvite_foundationId_status_createdAt_idx" ON "FoundationMemberInvite"("foundationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "FoundationMemberInvite_inviteeId_status_createdAt_idx" ON "FoundationMemberInvite"("inviteeId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "FoundationMemberInvite" ADD CONSTRAINT "FoundationMemberInvite_foundationId_fkey" FOREIGN KEY ("foundationId") REFERENCES "Foundation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationMemberInvite" ADD CONSTRAINT "FoundationMemberInvite_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationMemberInvite" ADD CONSTRAINT "FoundationMemberInvite_inviteeId_fkey" FOREIGN KEY ("inviteeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
