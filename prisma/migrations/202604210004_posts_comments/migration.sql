DO $$
BEGIN
  CREATE TYPE "PostVisibility" AS ENUM ('PUBLIC', 'FRIENDS', 'GROUP');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS "Post" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "groupId" TEXT,
  "visibility" "PostVisibility" NOT NULL DEFAULT 'PUBLIC',
  "content" TEXT NOT NULL,
  "mediaUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "metadata" JSONB,
  "commentsEnabled" BOOLEAN NOT NULL DEFAULT true,
  "isPinned" BOOLEAN NOT NULL DEFAULT false,
  "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "Comment" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "parentId" TEXT,
  "content" TEXT NOT NULL,
  "isEdited" BOOLEAN NOT NULL DEFAULT false,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "editedAt" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Comment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Post_authorId_createdAt_idx"
ON "Post"("authorId", "createdAt");
CREATE INDEX IF NOT EXISTS "Post_groupId_createdAt_idx"
ON "Post"("groupId", "createdAt");
CREATE INDEX IF NOT EXISTS "Post_visibility_createdAt_idx"
ON "Post"("visibility", "createdAt");
CREATE INDEX IF NOT EXISTS "Post_isArchived_createdAt_idx"
ON "Post"("isArchived", "createdAt");

CREATE INDEX IF NOT EXISTS "Comment_postId_createdAt_idx"
ON "Comment"("postId", "createdAt");
CREATE INDEX IF NOT EXISTS "Comment_authorId_createdAt_idx"
ON "Comment"("authorId", "createdAt");
CREATE INDEX IF NOT EXISTS "Comment_parentId_createdAt_idx"
ON "Comment"("parentId", "createdAt");

DO $$
BEGIN
  ALTER TABLE "Post"
    ADD CONSTRAINT "Post_authorId_fkey"
    FOREIGN KEY ("authorId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Post"
    ADD CONSTRAINT "Post_groupId_fkey"
    FOREIGN KEY ("groupId")
    REFERENCES "CommunityGroup"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Comment"
    ADD CONSTRAINT "Comment_postId_fkey"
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
  ALTER TABLE "Comment"
    ADD CONSTRAINT "Comment_authorId_fkey"
    FOREIGN KEY ("authorId")
    REFERENCES "User"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE "Comment"
    ADD CONSTRAINT "Comment_parentId_fkey"
    FOREIGN KEY ("parentId")
    REFERENCES "Comment"("id")
    ON DELETE SET NULL
    ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
