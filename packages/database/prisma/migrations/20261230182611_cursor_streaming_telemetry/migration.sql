-- AlterTable
ALTER TABLE "ReportJob" ADD COLUMN "durationMs" INTEGER;
ALTER TABLE "ReportJob" ADD COLUMN "peakHeapMB" REAL;
ALTER TABLE "ReportJob" ADD COLUMN "rowsProcessed" INTEGER;

-- CreateIndex
CREATE INDEX "Order_datasetId_id_idx" ON "Order"("datasetId", "id");

-- CreateIndex
CREATE INDEX "Order_datasetId_createdAt_idx" ON "Order"("datasetId", "createdAt");
