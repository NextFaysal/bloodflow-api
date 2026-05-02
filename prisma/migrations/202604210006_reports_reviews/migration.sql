DO $$
BEGIN
  CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "ReviewDecision" AS ENUM ('APPROVE', 'REJECT', 'ESCALATE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS "Report" (
  "id" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "targetType" "ModerationTargetType" NOT NULL,
  "targetId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "details" TEXT,
  "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
  "linkedFlagId" TEXT,
  "reviewedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "Review" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "decision" "ReviewDecision" NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Report_reporterId_createdAt_idx"
ON "Report"("reporterId", "createdAt");
CREATE INDEX IF NOT EXISTS "Report_targetType_targetId_status_idx"
ON "Report"("targetType", "targetId", "status");
CREATE INDEX IF NOT EXISTS "Report_status_createdAt_idx"
ON "Report"("status", "createdAt");

CREATE INDEX IF NOT EXISTS "Review_reportId_createdAt_idx"
ON "Review"("reportId", "createdAt");
CREATE INDEX IF NOT EXISTS "Review_reviewerId_createdAt_idx"
ON "Review"("reviewerId", "createdAt");
CREATE INDEX IF NOT EXISTS "Review_decision_createdAt_idx"
ON "Review"("decision", "createdAt");

DO $$
BEGIN
  ALTER TABLE "Report"
    ADD CONSTRAINT "Report_reporterId_fkey"
    FOREIGN KEY ("reporterId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Report"
    ADD CONSTRAINT "Report_reviewedById_fkey"
    FOREIGN KEY ("reviewedById")
    REFERENCES "User"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Report"
    ADD CONSTRAINT "Report_linkedFlagId_fkey"
    FOREIGN KEY ("linkedFlagId")
    REFERENCES "ModerationFlag"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Review"
    ADD CONSTRAINT "Review_reportId_fkey"
    FOREIGN KEY ("reportId")
    REFERENCES "Report"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Review"
    ADD CONSTRAINT "Review_reviewerId_fkey"
    FOREIGN KEY ("reviewerId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
