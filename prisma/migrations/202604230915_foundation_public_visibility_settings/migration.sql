-- AlterTable
ALTER TABLE "Foundation"
ADD COLUMN "publicBranchLimit" INTEGER NOT NULL DEFAULT 6,
ADD COLUMN "publicShowBranches" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "publicShowCampaigns" BOOLEAN NOT NULL DEFAULT true;
