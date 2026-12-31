-- CreateTable
CREATE TABLE "ReportTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "layoutConfig" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ReportTemplate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BrandAsset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BrandAsset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ReportJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "templateId" TEXT,
    "reportType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "fromDate" DATETIME NOT NULL,
    "toDate" DATETIME NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "artifactId" TEXT,
    "idempotencyKey" TEXT,
    "configJson" TEXT,
    "layoutSnapshot" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ReportJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReportJob_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "Dataset" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReportJob_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ReportTemplate" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ReportJob_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "ReportArtifact" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ReportJob" ("artifactId", "attempts", "completedAt", "configJson", "createdAt", "datasetId", "errorMessage", "fromDate", "id", "idempotencyKey", "progress", "reportType", "startedAt", "status", "toDate", "updatedAt", "userId") SELECT "artifactId", "attempts", "completedAt", "configJson", "createdAt", "datasetId", "errorMessage", "fromDate", "id", "idempotencyKey", "progress", "reportType", "startedAt", "status", "toDate", "updatedAt", "userId" FROM "ReportJob";
DROP TABLE "ReportJob";
ALTER TABLE "new_ReportJob" RENAME TO "ReportJob";
CREATE UNIQUE INDEX "ReportJob_artifactId_key" ON "ReportJob"("artifactId");
CREATE INDEX "ReportJob_userId_idx" ON "ReportJob"("userId");
CREATE INDEX "ReportJob_datasetId_idx" ON "ReportJob"("datasetId");
CREATE INDEX "ReportJob_templateId_idx" ON "ReportJob"("templateId");
CREATE INDEX "ReportJob_status_idx" ON "ReportJob"("status");
CREATE INDEX "ReportJob_createdAt_idx" ON "ReportJob"("createdAt");
CREATE INDEX "ReportJob_idempotencyKey_idx" ON "ReportJob"("idempotencyKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "ReportTemplate_userId_idx" ON "ReportTemplate"("userId");

-- CreateIndex
CREATE INDEX "BrandAsset_userId_idx" ON "BrandAsset"("userId");
