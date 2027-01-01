import { Job } from 'bullmq';
import { prisma, generateSalesSummary, generateOrderAnalytics, generateReportAnalyticsStreaming } from 'database';
import {
  CSV_LIMITS,
  CompiledFormula,
  DatasetAnalyticsAccumulator,
  DatasetSchemaMetadata,
  DynamicReportData,
  FormulaEvaluationSummary,
  FormulaMetricDefinition,
  JOB_STATUS,
  REPORT_TYPES,
  ReportConfigDTO,
  ReportConfigSchema,
  ReportLayoutConfig,
  ReportLayoutConfigSchema,
  TypeValidationFailure,
  TypeValidationSummary,
  buildChartSpecs,
  createFormulaLookup,
  evaluateFormulasForRow,
  inferSchemaFromCsvFile,
  parseCsvFile,
  resolveAndValidateFormulas,
  validateValueForType,
} from 'shared';
import { generatePDF, generateDynamicPDF } from './pdf/generator';
import { generateBrandedPDF } from './pdf/branded-generator';
import { renderPdfInThread } from './threads/render-runner';
import { LocalArtifactStorage } from './storage/LocalArtifactStorage';
import path from 'path';
import fs from 'fs';

function findRepoRoot(startDir: string): string {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 10; i++) {
    if (fs.existsSync(path.join(dir, 'docker-compose.yml'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir, '../../..');
}

const REPO_ROOT = findRepoRoot(__dirname);

const LOGOS_STORAGE_DIR = process.env.LOGOS_STORAGE_DIR
  ? path.resolve(process.env.LOGOS_STORAGE_DIR)
  : path.join(REPO_ROOT, 'storage', 'logos');

const REPORTS_STORAGE_DIR = process.env.REPORTS_STORAGE_DIR
  ? path.resolve(process.env.REPORTS_STORAGE_DIR)
  : path.join(REPO_ROOT, 'apps', 'worker', 'storage', 'reports');

const storage = new LocalArtifactStorage(REPORTS_STORAGE_DIR);
const DEFAULT_PREVIEW_LIMIT = Number(process.env.PDF_PREVIEW_LIMIT) || CSV_LIMITS.PREVIEW_ROWS;

export default async function (job: Job) {
  let { jobId } = job.data;

  try {
    // Handle scheduled cron jobs
    if (job.name === 'schedule-daily-sales-report') {
      const targetEmail = process.env.DAILY_REPORT_USER_EMAIL;
      if (!targetEmail) {
        console.log(JSON.stringify({ level: 'info', event: 'daily_report_skipped', reason: 'DAILY_REPORT_USER_EMAIL not set' }));
        return { status: 'skipped' };
      }

      const toDate = new Date();
      toDate.setHours(0, 0, 0, 0);
      const fromDate = new Date(toDate);
      fromDate.setDate(fromDate.getDate() - 1);

      const user = await prisma.user.findFirst({ where: { email: targetEmail } });
      if (!user) throw new Error(`No user found for DAILY_REPORT_USER_EMAIL: ${targetEmail}`);

      const dataset = await prisma.dataset.findFirst({ where: { userId: user.id } });
      if (!dataset) throw new Error('No dataset found for scheduled report');

      const scheduledJob = await prisma.reportJob.create({
        data: {
          userId: user.id,
          datasetId: dataset.id,
          reportType: REPORT_TYPES.SALES_SUMMARY,
          fromDate,
          toDate,
          status: JOB_STATUS.QUEUED
        }
      });
      jobId = scheduledJob.id;
    }

    const reportJob = await prisma.reportJob.findUnique({
      where: { id: jobId },
      include: { dataset: true }
    });

    if (!reportJob) {
      throw new Error(`Job not found: ${jobId}`);
    }

    // 10% → Job started
    await prisma.reportJob.update({
      where: { id: jobId },
      data: {
        status: JOB_STATUS.PROCESSING,
        startedAt: new Date(),
        progress: 10,
        attempts: job.attemptsMade + 1,
        errorMessage: null
      }
    });

    let pdfBuffer: Buffer;

    // Custom Report Builder layoutSnapshot branch (branded multi-chart PDF)
    if (reportJob.layoutSnapshot && reportJob.reportType !== REPORT_TYPES.CSV_REPORT) {
      let parsedLayout: ReportLayoutConfig | null = null;
      try {
        const res = ReportLayoutConfigSchema.safeParse(JSON.parse(reportJob.layoutSnapshot));
        if (res.success) parsedLayout = res.data;
      } catch {
        parsedLayout = null;
      }

      if (parsedLayout) {
        const startMs = Date.now();
        let peakHeapBytes = process.memoryUsage().heapUsed;
        let lastReportedPct = 10;

        const { analytics, rowsProcessed } = await generateReportAnalyticsStreaming(
          reportJob.datasetId,
          reportJob.userId,
          {
            fromDate: reportJob.fromDate,
            toDate: reportJob.toDate,
            batchSize: 500,
            topOrdersLimit:
              parsedLayout.widgets.find((w) => w.type === 'top_orders_table')?.config?.limit ?? 10,
            onBatchProgress: async ({ rowsProcessed: done, totalRows }) => {
              const heap = process.memoryUsage().heapUsed;
              if (heap > peakHeapBytes) peakHeapBytes = heap;
              const pct = totalRows > 0 ? Math.min(70, Math.round(10 + (done / totalRows) * 60)) : 70;
              if (pct >= lastReportedPct + 5 || done === totalRows) {
                lastReportedPct = pct;
                await job.updateProgress(pct);
                await prisma.reportJob.update({
                  where: { id: jobId },
                  data: { progress: pct, rowsProcessed: done },
                });
              }
            },
          }
        );

        let logoPath: string | null = null;
        if (parsedLayout.branding.logoAssetId) {
          const asset = await prisma.brandAsset.findUnique({
            where: { id: parsedLayout.branding.logoAssetId },
          });
          if (asset && asset.userId === reportJob.userId) {
            const resolvedLogo = path.resolve(asset.storagePath);
            if (resolvedLogo.startsWith(LOGOS_STORAGE_DIR + path.sep)) {
              logoPath = resolvedLogo;
            }
          }
        }

        await job.updateProgress(75);
        await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 75 } });

        const fileName = `report_${reportJob.reportType}_${jobId}.pdf`;
        const targetPath = path.resolve(REPORTS_STORAGE_DIR, `${jobId}_${fileName}`);
        if (!targetPath.startsWith(REPORTS_STORAGE_DIR + path.sep)) {
          throw new Error('Invalid report artifact output path');
        }

        const renderRes = await renderPdfInThread({
          mode: 'branded',
          targetPath,
          payload: { analytics, layout: parsedLayout, logoPath },
        });

        await job.updateProgress(95);
        let artifact;
        try {
          artifact = await prisma.reportArtifact.upsert({
            where: { jobId },
            update: {
              fileName,
              storagePath: renderRes.storagePath,
              mimeType: 'application/pdf',
              fileSize: renderRes.sizeBytes,
            },
            create: {
              jobId,
              fileName,
              storagePath: renderRes.storagePath,
              mimeType: 'application/pdf',
              fileSize: renderRes.sizeBytes,
            },
          });
        } catch (dbErr) {
          const fs = await import('fs/promises');
          await fs.unlink(renderRes.storagePath).catch(() => {});
          throw dbErr;
        }

        const durationMs = Date.now() - startMs;
        const peakHeapMB = Number((Math.max(peakHeapBytes, process.memoryUsage().heapUsed) / (1024 * 1024)).toFixed(2));

        await prisma.reportJob.update({
          where: { id: jobId },
          data: {
            status: JOB_STATUS.COMPLETED,
            progress: 100,
            artifactId: artifact.id,
            rowsProcessed,
            durationMs,
            peakHeapMB,
            completedAt: new Date(),
          },
        });
        await job.updateProgress(100);
        return { status: 'success', rowsProcessed, durationMs, peakHeapMB };
      } else {
        const reportData = await generateSalesSummary(reportJob.fromDate, reportJob.toDate, reportJob.datasetId);
        await job.updateProgress(30);
        await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 30 } });
        await job.updateProgress(60);
        await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 60 } });
        pdfBuffer = await generatePDF(reportData);
      }
    } else if (reportJob.reportType === REPORT_TYPES.CSV_REPORT) {
      const dataset = reportJob.dataset;
      if (!dataset.storagePath) {
        throw new Error(`Dataset ${dataset.id} does not have a source CSV file reference`);
      }

      // Parse and validate optional per-job report configuration
      let reportConfig: ReportConfigDTO | undefined;
      if (reportJob.configJson) {
        try {
          const parsedCfg = ReportConfigSchema.safeParse(JSON.parse(reportJob.configJson));
          if (parsedCfg.success) {
            reportConfig = parsedCfg.data;
          }
        } catch {
          reportConfig = undefined;
        }
      }

      // Load persisted schema (including any user overrides), or infer on the fly for Phase 1 datasets
      let schema: DatasetSchemaMetadata | null = null;
      if (dataset.schemaJson) {
        try {
          schema = JSON.parse(dataset.schemaJson) as DatasetSchemaMetadata;
        } catch {
          schema = null;
        }
      }

      if (!schema) {
        const inferred = await inferSchemaFromCsvFile(dataset.storagePath, {
          previewLimit: DEFAULT_PREVIEW_LIMIT,
          sampleLimit: Number(process.env.SCHEMA_SAMPLE_LIMIT) || 5000,
          maxRows: Number(process.env.MAX_CSV_ROWS) || CSV_LIMITS.MAX_ROWS,
          maxColumns: CSV_LIMITS.MAX_COLUMNS,
        });
        schema = inferred.schema;
      }

      // Resolve & validate immutable formula snapshot (config.formulas > dataset.formulasJson)
      let rawFormulas: FormulaMetricDefinition[] = [];
      if (reportConfig?.formulas && Array.isArray(reportConfig.formulas)) {
        rawFormulas = reportConfig.formulas;
      } else if (dataset.formulasJson) {
        try {
          const parsedF = JSON.parse(dataset.formulasJson);
          if (Array.isArray(parsedF)) rawFormulas = parsedF;
        } catch {
          rawFormulas = [];
        }
      }

      let compiledFormulas: CompiledFormula[] = [];
      let derivedSchemaColumns: typeof schema.columns = [];
      if (rawFormulas.length > 0) {
        const formulaResolution = resolveAndValidateFormulas(schema.columns, rawFormulas);
        if (!formulaResolution.valid) {
          throw new Error(
            `Formula validation failed: ${formulaResolution.issues.map((i) => i.message).join('; ')}`
          );
        }
        compiledFormulas = formulaResolution.ordered;
        derivedSchemaColumns = formulaResolution.derivedColumns;
      }

      // Build combined schema (original + derived calculated columns) for analytics
      const combinedSchema: DatasetSchemaMetadata = {
        ...schema,
        columns: [...schema.columns, ...derivedSchemaColumns],
      };

      // Filter selected columns against actual schema columns (server-side guard)
      const selectedColumnIds =
        reportConfig?.selectedColumnIds && reportConfig.selectedColumnIds.length > 0
          ? reportConfig.selectedColumnIds.filter((id) => schema!.columns.some((c) => c.id === id))
          : undefined;

      const activeSourceColumns =
        selectedColumnIds && selectedColumnIds.length > 0
          ? schema.columns.filter((c) => selectedColumnIds.includes(c.id))
          : schema.columns;

      const activeCombinedColumnIds =
        selectedColumnIds && selectedColumnIds.length > 0
          ? [...selectedColumnIds, ...derivedSchemaColumns.map((c) => c.id)]
          : undefined;

      const previewLimit = reportConfig?.previewRows ?? DEFAULT_PREVIEW_LIMIT;

      const typeValidation: TypeValidationSummary = {
        totalChecked: 0,
        failureCount: 0,
        sampleFailures: [],
        failuresByColumn: {},
      };
      const formulaSummary: FormulaEvaluationSummary = {
        totalEvaluated: 0,
        errorCount: 0,
        errorsByMetric: {},
        sampleErrors: [],
      };
      const maxTypeFailures = 20;
      const previewRowsWithCalcs: Record<string, string>[] = [];

      const analyticsAcc = new DatasetAnalyticsAccumulator(combinedSchema, {
        selectedColumnIds: activeCombinedColumnIds,
      });
      const preparedFormulaLookup =
        compiledFormulas.length > 0 && schema
          ? createFormulaLookup(schema.columns, compiledFormulas)
          : undefined;

      const summary = await parseCsvFile(dataset.storagePath, {
        previewLimit,
        maxRows: Number(process.env.MAX_CSV_ROWS) || CSV_LIMITS.MAX_ROWS,
        maxColumns: CSV_LIMITS.MAX_COLUMNS,
        onRow: (row, rowNumber, isValid) => {
          let rowForAnalytics = row;
          if (compiledFormulas.length > 0 && schema) {
            const evalRes = evaluateFormulasForRow(
              row,
              rowNumber,
              schema.columns,
              compiledFormulas,
              preparedFormulaLookup
            );
            rowForAnalytics = evalRes.augmentedRow;
            formulaSummary.totalEvaluated += compiledFormulas.length;
            if (evalRes.errors.length > 0) {
              formulaSummary.errorCount += evalRes.errors.length;
              for (const err of evalRes.errors) {
                formulaSummary.errorsByMetric[err.metricId] =
                  (formulaSummary.errorsByMetric[err.metricId] || 0) + 1;
                if (formulaSummary.sampleErrors.length < 20) {
                  formulaSummary.sampleErrors.push(err);
                }
              }
            }
          }

          if (previewRowsWithCalcs.length < previewLimit) {
            previewRowsWithCalcs.push(rowForAnalytics);
          }

          analyticsAcc.addRow(rowForAnalytics, isValid);
          if (!schema) return;
          for (const col of activeSourceColumns) {
            if (col.selectedType === 'String' || col.selectedType === 'Unknown') continue;
            const rawVal = row[col.headerKey];
            if (rawVal === undefined) continue;
            typeValidation.totalChecked++;
            const check = validateValueForType(rawVal, col.selectedType);
            if (!check.valid) {
              typeValidation.failureCount++;
              typeValidation.failuresByColumn[col.id] =
                (typeValidation.failuresByColumn[col.id] || 0) + 1;
              if (typeValidation.sampleFailures.length < maxTypeFailures) {
                const failure: TypeValidationFailure = {
                  rowNumber,
                  columnId: col.id,
                  columnName: col.originalName,
                  expectedType: col.selectedType,
                  value: rawVal.slice(0, 60),
                  reason: check.reason || 'Incompatible value',
                };
                typeValidation.sampleFailures.push(failure);
              }
            }
          }
        },
      });

      // 50% → Calculating statistics
      await job.updateProgress(50);
      await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 50 } });
      const analytics = analyticsAcc.buildAnalytics();

      // 65% → Preparing visualizations
      await job.updateProgress(65);
      await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 65 } });
      const chartsEnabled = reportConfig?.includeCharts !== false;
      const charts = chartsEnabled ? buildChartSpecs(analytics) : [];

      const updatedSchemaColumns = schema.columns.map((col) => ({
        ...col,
        typeIssueCount: typeValidation.failuresByColumn[col.id] || 0,
      }));
      const activeUpdatedSourceColumns =
        selectedColumnIds && selectedColumnIds.length > 0
          ? updatedSchemaColumns.filter((c) => selectedColumnIds.includes(c.id))
          : updatedSchemaColumns;

      // Keep persisted source schema separate from derived calculated columns
      const updatedSchema: DatasetSchemaMetadata = {
        ...schema,
        columns: updatedSchemaColumns,
      };

      await prisma.dataset.update({
        where: { id: dataset.id },
        data: {
          rowCount: summary.totalRows,
          invalidRowCount: summary.invalidRows,
          columnsJson: JSON.stringify(summary.headers),
          schemaJson: JSON.stringify(updatedSchema),
          schemaStatus: updatedSchema.status,
        },
      });

      // Enrich derived columns with FULL-DATASET counts from analytics (not just preview slice)
      const enrichedDerivedColumns = derivedSchemaColumns.map((dc) => {
        const samples = previewRowsWithCalcs
          .map((r) => r[dc.headerKey])
          .filter((v) => v !== undefined && v !== '')
          .slice(0, 4);
        const numStat = analytics.numeric.find((n) => n.columnId === dc.id);
        const catStat = analytics.categorical.find((c) => c.columnId === dc.id);
        const dateStat = analytics.dates.find((d) => d.columnId === dc.id);
        const nonEmpty = numStat?.count ?? catStat?.count ?? dateStat?.count ?? 0;
        const missing = numStat?.missingCount ?? catStat?.missingCount ?? dateStat?.missingCount ?? Math.max(0, summary.totalRows - nonEmpty);
        return {
          ...dc,
          sampleValues: samples,
          nonEmptyCount: nonEmpty,
          missingCount: missing,
          typeIssueCount: dc.formulaId ? formulaSummary.errorsByMetric[dc.formulaId] || 0 : 0,
        };
      });

      const reportSchemaColumns = [...activeUpdatedSourceColumns, ...enrichedDerivedColumns];
      const activeHeaders = reportSchemaColumns.map((c) => c.headerKey);
      const activeOriginalHeaders = reportSchemaColumns.map((c) => c.isCalculated ? `${c.originalName} [calc]` : c.originalName);

      const dynamicReportData: DynamicReportData = {
        title: reportConfig?.title || `${dataset.name} — Analytics Report`,
        datasetName: dataset.name,
        sourceFileName: dataset.sourceFileName || `${dataset.name}.csv`,
        generatedAt: new Date().toISOString(),
        headers: activeHeaders.length > 0 ? activeHeaders : summary.headers,
        originalHeaders: activeOriginalHeaders.length > 0 ? activeOriginalHeaders : summary.originalHeaders,
        duplicateHeaders: summary.duplicateHeaders,
        columnCount: activeHeaders.length > 0 ? activeHeaders.length : summary.columnCount,
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        invalidRows: summary.invalidRows,
        emptyLinesSkipped: summary.emptyLinesSkipped,
        previewLimit,
        previewRows: previewRowsWithCalcs,
        invalidRowDetails: summary.invalidRowDetails,
        schemaStatus: updatedSchema.status,
        schemaColumns: reportSchemaColumns,
        typeValidation,
        analytics,
        charts,
        config: reportConfig,
        formulas: compiledFormulas.map((c) => c.metric),
        formulaSummary: compiledFormulas.length > 0 ? formulaSummary : undefined,
      };

      // If a custom branded layout snapshot was attached, render via branded_dynamic worker thread
      if (reportJob.layoutSnapshot) {
        let parsedLayout: ReportLayoutConfig | null = null;
        try {
          const res = ReportLayoutConfigSchema.safeParse(JSON.parse(reportJob.layoutSnapshot));
          if (res.success) parsedLayout = res.data;
        } catch {
          parsedLayout = null;
        }

        if (parsedLayout) {
          const startMs = Date.now();
          let logoPath: string | null = null;
          if (parsedLayout.branding.logoAssetId) {
            const asset = await prisma.brandAsset.findUnique({
              where: { id: parsedLayout.branding.logoAssetId },
            });
            if (asset && asset.userId === reportJob.userId) {
              const resolvedLogo = path.resolve(asset.storagePath);
              if (resolvedLogo.startsWith(LOGOS_STORAGE_DIR + path.sep)) {
                logoPath = resolvedLogo;
              }
            }
          }

          await job.updateProgress(75);
          await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 75 } });

          const fileName = `report_${reportJob.reportType}_${jobId}.pdf`;
          const targetPath = path.resolve(REPORTS_STORAGE_DIR, `${jobId}_${fileName}`);
          if (!targetPath.startsWith(REPORTS_STORAGE_DIR + path.sep)) {
            throw new Error('Invalid report artifact output path');
          }

          const renderRes = await renderPdfInThread({
            mode: 'branded_dynamic',
            targetPath,
            payload: { data: dynamicReportData, layout: parsedLayout, logoPath },
          });

          await job.updateProgress(95);
          let artifact;
          try {
            artifact = await prisma.reportArtifact.upsert({
              where: { jobId },
              update: {
                fileName,
                storagePath: renderRes.storagePath,
                mimeType: 'application/pdf',
                fileSize: renderRes.sizeBytes,
              },
              create: {
                jobId,
                fileName,
                storagePath: renderRes.storagePath,
                mimeType: 'application/pdf',
                fileSize: renderRes.sizeBytes,
              },
            });
          } catch (dbErr) {
            const fs = await import('fs/promises');
            await fs.unlink(renderRes.storagePath).catch(() => {});
            throw dbErr;
          }

          const durationMs = Date.now() - startMs;
          const peakHeapMB = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2));
          await prisma.reportJob.update({
            where: { id: jobId },
            data: {
              status: JOB_STATUS.COMPLETED,
              progress: 100,
              artifactId: artifact.id,
              rowsProcessed: summary.totalRows,
              durationMs,
              peakHeapMB,
              completedAt: new Date(),
            },
          });
          await job.updateProgress(100);
          return { status: 'success', rowsProcessed: summary.totalRows, durationMs, peakHeapMB };
        }
      }

      // 80% → PDF generated
      pdfBuffer = await generateDynamicPDF(dynamicReportData);
    } else if (reportJob.reportType === REPORT_TYPES.SALES_SUMMARY) {
      const reportData = await generateSalesSummary(reportJob.fromDate, reportJob.toDate, reportJob.datasetId);
      await job.updateProgress(30);
      await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 30 } });
      await job.updateProgress(60);
      await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 60 } });
      pdfBuffer = await generatePDF(reportData);
    } else if (reportJob.reportType === REPORT_TYPES.ORDER_ANALYTICS) {
      const reportData = await generateOrderAnalytics(reportJob.fromDate, reportJob.toDate, reportJob.datasetId);
      await job.updateProgress(30);
      await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 30 } });
      await job.updateProgress(60);
      await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 60 } });
      pdfBuffer = await generatePDF(reportData);
    } else {
      throw new Error(`Unsupported report type: ${reportJob.reportType}`);
    }

    await job.updateProgress(80);
    await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 80 } });

    // 95% → Artifact stored
    const fileName = `report_${reportJob.reportType}_${jobId}.pdf`;
    
    // Check if artifact already exists (idempotency)
    let artifact;
    if (reportJob.artifactId) {
      artifact = await prisma.reportArtifact.findUnique({
        where: { id: reportJob.artifactId }
      });
    }
    
    if (!artifact) {
      const { path: storagePath, size } = await storage.store(jobId, fileName, pdfBuffer);
      
      try {
        artifact = await prisma.reportArtifact.create({
          data: {
            jobId,
            fileName,
            storagePath,
            mimeType: 'application/pdf',
            fileSize: size
          }
        });
      } catch (dbError: any) {
        // Cleanup orphaned file if DB update fails
        try {
          const fs = await import('fs/promises');
          await fs.unlink(storagePath);
        } catch (cleanupError) {
          console.error('Failed to cleanup orphaned file:', cleanupError);
        }
        throw dbError;
      }
    }

    await job.updateProgress(95);
    await prisma.reportJob.update({ where: { id: jobId }, data: { progress: 95, artifactId: artifact.id } });

    // 100% → DB marked completed
    await prisma.reportJob.update({
      where: { id: jobId },
      data: {
        status: JOB_STATUS.COMPLETED,
        progress: 100,
        completedAt: new Date()
      }
    });
    await job.updateProgress(100);

    return { status: 'success' };
  } catch (error: any) {
    console.error(JSON.stringify({ level: 'error', event: 'job_failed', jobId, error: error?.message || 'Worker failure' }));

    if (jobId) {
      await prisma.reportJob.update({
        where: { id: jobId },
        data: {
          status: JOB_STATUS.FAILED,
          errorMessage: error.message || 'Worker failure',
          completedAt: new Date()
        }
      }).catch((dbErr) => {
        console.error(JSON.stringify({ level: 'error', event: 'job_status_update_failed', jobId, error: dbErr?.message }));
      });
    }

    throw error;
  }
}
