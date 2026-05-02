DO $$
BEGIN
  CREATE TYPE "PostReactionType" AS ENUM ('LIKE', 'CARE', 'SUPPORT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "ShareContentType" AS ENUM ('POST', 'BLOOD_REQUEST');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "SharePlatform" AS ENUM ('FACEBOOK', 'WHATSAPP', 'BLOG');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "InteractionType" AS ENUM ('REACTION', 'COMMENT', 'SHARE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE "UserProfile"
  ADD COLUMN IF NOT EXISTS "volunteerStreak" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "longestStreak" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastActiveDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "volunteerScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "weeklyActionPoints" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "PostReaction" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "PostReactionType" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PostReaction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ShareLog" (
  "id" TEXT NOT NULL,
  "sharerId" TEXT NOT NULL,
  "contentId" TEXT NOT NULL,
  "contentType" "ShareContentType" NOT NULL,
  "platform" "SharePlatform" NOT NULL,
  "shareUrl" TEXT NOT NULL,
  "deepLink" TEXT NOT NULL,
  "donationAttributed" BOOLEAN NOT NULL DEFAULT false,
  "attributedDonorId" TEXT,
  "attributedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShareLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DailyActivityLog" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DailyActivityLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "InteractionLog" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "InteractionType" NOT NULL,
  "postId" TEXT,
  "bloodRequestId" TEXT,
  "score" INTEGER NOT NULL DEFAULT 0,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InteractionLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PostReaction_postId_userId_key"
ON "PostReaction"("postId", "userId");
CREATE INDEX IF NOT EXISTS "PostReaction_postId_type_createdAt_idx"
ON "PostReaction"("postId", "type", "createdAt");
CREATE INDEX IF NOT EXISTS "PostReaction_userId_createdAt_idx"
ON "PostReaction"("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "ShareLog_sharerId_contentId_idx"
ON "ShareLog"("sharerId", "contentId");
CREATE INDEX IF NOT EXISTS "ShareLog_contentId_idx"
ON "ShareLog"("contentId");

CREATE UNIQUE INDEX IF NOT EXISTS "DailyActivityLog_userId_date_key"
ON "DailyActivityLog"("userId", "date");
CREATE INDEX IF NOT EXISTS "DailyActivityLog_userId_date_idx"
ON "DailyActivityLog"("userId", "date");

CREATE INDEX IF NOT EXISTS "InteractionLog_userId_type_createdAt_idx"
ON "InteractionLog"("userId", "type", "createdAt");
CREATE INDEX IF NOT EXISTS "InteractionLog_postId_createdAt_idx"
ON "InteractionLog"("postId", "createdAt");
CREATE INDEX IF NOT EXISTS "InteractionLog_bloodRequestId_createdAt_idx"
ON "InteractionLog"("bloodRequestId", "createdAt");
CREATE INDEX IF NOT EXISTS "InteractionLog_userId_postId_idx"
ON "InteractionLog"("userId", "postId");
CREATE INDEX IF NOT EXISTS "InteractionLog_userId_bloodRequestId_idx"
ON "InteractionLog"("userId", "bloodRequestId");

DO $$
BEGIN
  ALTER TABLE "PostReaction"
    ADD CONSTRAINT "PostReaction_postId_fkey"
    FOREIGN KEY ("postId")
    REFERENCES "Post"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "PostReaction"
    ADD CONSTRAINT "PostReaction_userId_fkey"
    FOREIGN KEY ("userId")
    REFERENCES "User"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "ShareLog"
    ADD CONSTRAINT "ShareLog_sharerId_fkey"
    FOREIGN KEY ("sharerId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "DailyActivityLog"
    ADD CONSTRAINT "DailyActivityLog_userId_fkey"
    FOREIGN KEY ("userId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "InteractionLog"
    ADD CONSTRAINT "InteractionLog_userId_fkey"
    FOREIGN KEY ("userId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "InteractionLog"
    ADD CONSTRAINT "InteractionLog_postId_fkey"
    FOREIGN KEY ("postId")
    REFERENCES "Post"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "InteractionLog"
    ADD CONSTRAINT "InteractionLog_bloodRequestId_fkey"
    FOREIGN KEY ("bloodRequestId")
    REFERENCES "BloodRequest"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
