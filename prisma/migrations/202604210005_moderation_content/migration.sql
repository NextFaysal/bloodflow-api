DO $$
BEGIN
  CREATE TYPE "ModerationTargetType" AS ENUM ('POST', 'COMMENT', 'GROUP', 'USER', 'MESSAGE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "ModerationFlagSource" AS ENUM ('USER_REPORT', 'SYSTEM_SCAN', 'MANUAL_REVIEW');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "ModerationFlagStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "ModerationActionType" AS ENUM (
    'HIDE_POST',
    'RESTORE_POST',
    'LOCK_POST_COMMENTS',
    'UNLOCK_POST_COMMENTS',
    'HIDE_COMMENT',
    'RESTORE_COMMENT',
    'DEACTIVATE_GROUP',
    'ACTIVATE_GROUP',
    'WARN_USER',
    'BAN_USER',
    'UNBAN_USER'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS "ModerationFlag" (
  "id" TEXT NOT NULL,
  "targetType" "ModerationTargetType" NOT NULL,
  "targetId" TEXT NOT NULL,
  "source" "ModerationFlagSource" NOT NULL DEFAULT 'SYSTEM_SCAN',
  "reason" TEXT,
  "confidence" DOUBLE PRECISION,
  "status" "ModerationFlagStatus" NOT NULL DEFAULT 'OPEN',
  "reportedById" TEXT,
  "assignedToId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "ModerationFlag_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ModerationAction" (
  "id" TEXT NOT NULL,
  "flagId" TEXT,
  "targetType" "ModerationTargetType" NOT NULL,
  "targetId" TEXT NOT NULL,
  "actionType" "ModerationActionType" NOT NULL,
  "reason" TEXT,
  "metadata" JSONB,
  "performedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ModerationAction_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ModerationFlag_targetType_targetId_status_idx"
ON "ModerationFlag"("targetType", "targetId", "status");
CREATE INDEX IF NOT EXISTS "ModerationFlag_status_createdAt_idx"
ON "ModerationFlag"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "ModerationFlag_reportedById_createdAt_idx"
ON "ModerationFlag"("reportedById", "createdAt");

CREATE INDEX IF NOT EXISTS "ModerationAction_flagId_idx"
ON "ModerationAction"("flagId");
CREATE INDEX IF NOT EXISTS "ModerationAction_targetType_targetId_createdAt_idx"
ON "ModerationAction"("targetType", "targetId", "createdAt");
CREATE INDEX IF NOT EXISTS "ModerationAction_actionType_createdAt_idx"
ON "ModerationAction"("actionType", "createdAt");
CREATE INDEX IF NOT EXISTS "ModerationAction_performedById_createdAt_idx"
ON "ModerationAction"("performedById", "createdAt");

DO $$
BEGIN
  ALTER TABLE "ModerationFlag"
    ADD CONSTRAINT "ModerationFlag_reportedById_fkey"
    FOREIGN KEY ("reportedById")
    REFERENCES "User"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "ModerationFlag"
    ADD CONSTRAINT "ModerationFlag_assignedToId_fkey"
    FOREIGN KEY ("assignedToId")
    REFERENCES "User"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "ModerationAction"
    ADD CONSTRAINT "ModerationAction_flagId_fkey"
    FOREIGN KEY ("flagId")
    REFERENCES "ModerationFlag"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "ModerationAction"
    ADD CONSTRAINT "ModerationAction_performedById_fkey"
    FOREIGN KEY ("performedById")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
