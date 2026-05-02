DO $$
BEGIN
  CREATE TYPE "GroupVisibility" AS ENUM ('PUBLIC', 'PRIVATE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "GroupJoinPolicy" AS ENUM ('OPEN', 'APPROVAL_ONLY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "GroupMemberRole" AS ENUM ('OWNER', 'ADMIN', 'MODERATOR', 'MEMBER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE "GroupJoinRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS "CommunityGroup" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "imageUrl" TEXT,
  "visibility" "GroupVisibility" NOT NULL DEFAULT 'PUBLIC',
  "joinPolicy" "GroupJoinPolicy" NOT NULL DEFAULT 'OPEN',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunityGroup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CommunityGroupMember" (
  "id" TEXT NOT NULL,
  "groupId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "GroupMemberRole" NOT NULL DEFAULT 'MEMBER',
  "isMuted" BOOLEAN NOT NULL DEFAULT false,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityGroupMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CommunityGroupJoinRequest" (
  "id" TEXT NOT NULL,
  "groupId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "GroupJoinRequestStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "resolvedById" TEXT,
  CONSTRAINT "CommunityGroupJoinRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommunityGroup_slug_key"
ON "CommunityGroup"("slug");
CREATE INDEX IF NOT EXISTS "CommunityGroup_visibility_updatedAt_idx"
ON "CommunityGroup"("visibility", "updatedAt");
CREATE INDEX IF NOT EXISTS "CommunityGroup_joinPolicy_updatedAt_idx"
ON "CommunityGroup"("joinPolicy", "updatedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "CommunityGroupMember_groupId_userId_key"
ON "CommunityGroupMember"("groupId", "userId");
CREATE INDEX IF NOT EXISTS "CommunityGroupMember_userId_role_joinedAt_idx"
ON "CommunityGroupMember"("userId", "role", "joinedAt");
CREATE INDEX IF NOT EXISTS "CommunityGroupMember_groupId_role_joinedAt_idx"
ON "CommunityGroupMember"("groupId", "role", "joinedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "CommunityGroupJoinRequest_groupId_userId_key"
ON "CommunityGroupJoinRequest"("groupId", "userId");
CREATE INDEX IF NOT EXISTS "CommunityGroupJoinRequest_groupId_status_requestedAt_idx"
ON "CommunityGroupJoinRequest"("groupId", "status", "requestedAt");
CREATE INDEX IF NOT EXISTS "CommunityGroupJoinRequest_userId_status_requestedAt_idx"
ON "CommunityGroupJoinRequest"("userId", "status", "requestedAt");

DO $$
BEGIN
  ALTER TABLE "CommunityGroup"
    ADD CONSTRAINT "CommunityGroup_createdById_fkey"
    FOREIGN KEY ("createdById")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "CommunityGroupMember"
    ADD CONSTRAINT "CommunityGroupMember_groupId_fkey"
    FOREIGN KEY ("groupId")
    REFERENCES "CommunityGroup"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "CommunityGroupMember"
    ADD CONSTRAINT "CommunityGroupMember_userId_fkey"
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
  ALTER TABLE "CommunityGroupJoinRequest"
    ADD CONSTRAINT "CommunityGroupJoinRequest_groupId_fkey"
    FOREIGN KEY ("groupId")
    REFERENCES "CommunityGroup"("id")
    ON DELETE CASCADE
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "CommunityGroupJoinRequest"
    ADD CONSTRAINT "CommunityGroupJoinRequest_userId_fkey"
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
  ALTER TABLE "CommunityGroupJoinRequest"
    ADD CONSTRAINT "CommunityGroupJoinRequest_resolvedById_fkey"
    FOREIGN KEY ("resolvedById")
    REFERENCES "User"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
