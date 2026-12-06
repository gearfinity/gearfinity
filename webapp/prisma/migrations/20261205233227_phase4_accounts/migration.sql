-- CreateEnum
CREATE TYPE "BuildKind" AS ENUM ('BUILD', 'ASSEMBLY');

-- CreateEnum
CREATE TYPE "Visibility" AS ENUM ('PRIVATE', 'UNLISTED', 'PUBLIC');

-- CreateEnum
CREATE TYPE "ContentField" AS ENUM ('BUILD_NAME', 'BUILD_DESCRIPTION', 'BUILD_TREE_NAMES', 'DISPLAY_NAME', 'COMMENT');

-- CreateEnum
CREATE TYPE "ModStatus" AS ENUM ('UNREVIEWED', 'FLAGGED', 'APPROVED', 'HIDDEN');

-- CreateEnum
CREATE TYPE "FilterVerdict" AS ENUM ('OK', 'FLAG', 'BLOCK');

-- CreateEnum
CREATE TYPE "ModEventType" AS ENUM ('CONTENT_EXPOSED', 'CONTENT_CHANGED', 'FILTER_FLAGGED', 'REPORTED', 'AUTO_HIDDEN', 'ACTION', 'USER_SUSPENDED', 'USER_RESTORED');

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "displayName" TEXT,
    "handle" TEXT,
    "termsAcceptedAt" TIMESTAMP(3),
    "termsVersion" TEXT,
    "suspendedAt" TIMESTAMP(3),
    "suspendedReason" TEXT,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rateLimit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "lastRequest" BIGINT NOT NULL,

    CONSTRAINT "rateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Build" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" "BuildKind" NOT NULL DEFAULT 'BUILD',
    "name" TEXT NOT NULL,
    "description" TEXT,
    "doc" JSONB NOT NULL,
    "docVersion" INTEGER NOT NULL,
    "partCount" INTEGER NOT NULL,
    "rev" INTEGER NOT NULL DEFAULT 1,
    "visibility" "Visibility" NOT NULL DEFAULT 'PRIVATE',
    "shareId" TEXT,
    "sharedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "forkedFromId" TEXT,
    "clientKey" TEXT,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "forkCount" INTEGER NOT NULL DEFAULT 0,
    "voteScore" INTEGER NOT NULL DEFAULT 0,
    "ratingSum" INTEGER NOT NULL DEFAULT 0,
    "ratingCount" INTEGER NOT NULL DEFAULT 0,
    "commentCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Build_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserContent" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "field" "ContentField" NOT NULL,
    "authorId" TEXT NOT NULL,
    "buildId" TEXT,
    "text" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "exposed" BOOLEAN NOT NULL DEFAULT false,
    "status" "ModStatus" NOT NULL DEFAULT 'UNREVIEWED',
    "verdict" "FilterVerdict" NOT NULL DEFAULT 'OK',
    "rules" TEXT[],
    "reportCount" INTEGER NOT NULL DEFAULT 0,
    "hiddenBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserContent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" TEXT NOT NULL,
    "buildId" TEXT NOT NULL,
    "contentId" TEXT,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "reporterKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModerationEvent" (
    "seq" BIGSERIAL NOT NULL,
    "type" "ModEventType" NOT NULL,
    "contentId" TEXT,
    "buildId" TEXT,
    "userId" TEXT,
    "reportId" TEXT,
    "textHash" TEXT,
    "action" TEXT,
    "reason" TEXT,
    "actor" TEXT,
    "idemKey" TEXT,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModerationEvent_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "SuspendedEmail" (
    "emailHash" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuspendedEmail_pkey" PRIMARY KEY ("emailHash")
);

-- CreateTable
CREATE TABLE "RateBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateBucket_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "TestMail" (
    "id" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "user_handle_key" ON "user"("handle");

-- CreateIndex
CREATE UNIQUE INDEX "session_token_key" ON "session"("token");

-- CreateIndex
CREATE INDEX "session_userId_idx" ON "session"("userId");

-- CreateIndex
CREATE INDEX "account_userId_idx" ON "account"("userId");

-- CreateIndex
CREATE INDEX "verification_identifier_idx" ON "verification"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "rateLimit_key_key" ON "rateLimit"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Build_shareId_key" ON "Build"("shareId");

-- CreateIndex
CREATE INDEX "Build_ownerId_kind_updatedAt_idx" ON "Build"("ownerId", "kind", "updatedAt");

-- CreateIndex
CREATE INDEX "Build_visibility_publishedAt_idx" ON "Build"("visibility", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Build_ownerId_clientKey_key" ON "Build"("ownerId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "UserContent_key_key" ON "UserContent"("key");

-- CreateIndex
CREATE INDEX "UserContent_buildId_idx" ON "UserContent"("buildId");

-- CreateIndex
CREATE INDEX "UserContent_authorId_idx" ON "UserContent"("authorId");

-- CreateIndex
CREATE INDEX "UserContent_status_exposed_idx" ON "UserContent"("status", "exposed");

-- CreateIndex
CREATE INDEX "Report_createdAt_idx" ON "Report"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Report_buildId_reporterKey_key" ON "Report"("buildId", "reporterKey");

-- CreateIndex
CREATE UNIQUE INDEX "ModerationEvent_idemKey_key" ON "ModerationEvent"("idemKey");

-- CreateIndex
CREATE INDEX "ModerationEvent_createdAt_idx" ON "ModerationEvent"("createdAt");

-- CreateIndex
CREATE INDEX "ModerationEvent_contentId_idx" ON "ModerationEvent"("contentId");

-- CreateIndex
CREATE INDEX "RateBucket_expires_idx" ON "RateBucket"("expires");

-- CreateIndex
CREATE INDEX "TestMail_to_createdAt_idx" ON "TestMail"("to", "createdAt");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Build" ADD CONSTRAINT "Build_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Build" ADD CONSTRAINT "Build_forkedFromId_fkey" FOREIGN KEY ("forkedFromId") REFERENCES "Build"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserContent" ADD CONSTRAINT "UserContent_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserContent" ADD CONSTRAINT "UserContent_buildId_fkey" FOREIGN KEY ("buildId") REFERENCES "Build"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_buildId_fkey" FOREIGN KEY ("buildId") REFERENCES "Build"("id") ON DELETE CASCADE ON UPDATE CASCADE;
