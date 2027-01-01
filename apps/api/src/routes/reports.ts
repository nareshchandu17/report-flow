import { Router, Request, Response } from 'express';
import { prisma, generateSalesSummary, generateOrderAnalytics, generateReportAnalytics } from 'database';
import {
  CreateReportSchema,
  CSV_LIMITS,
  CompiledFormula,
  DEFAULT_REPORT_LAYOUT_CONFIG,
  DatasetAnalyticsAccumulator,
  DatasetSchemaMetadata,
  DynamicBuilderAnalyticsData,
  FormulaEvaluationSummary,
  FormulaMetricDefinition,
  PaginationSchema,
  JOB_STATUS,
  REPORT_TYPES,
  SCHEMA_TYPES,
  ReportLayoutConfig,
  applyAndValidateSchemaOverrides,
  buildChartSpecs,
  buildDynamicWidgetsFromSchema,
  createFormulaLookup,
  evaluateFormulasForRow,
  inferSchemaFromCsvFile,
  parseCsvFile,
  resolveAndValidateFormulas,
} from 'shared';
import { reportQueue } from '../queue';
import { authMiddleware } from '../middleware/auth';
import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import path from 'path';
import { env } from '../config/env';

const router = Router();

function sanitizeDownloadFilename(name: string): string {
  const base = path.basename(name || 'report.pdf');
  return base.replace(/[\r\n"\\\/]/g, '_').replace(/[^\x20-\x7E]/g, '_') || 'report.pdf';
}

function sanitizeDatasetResponse(dataset: any) {
  if (!dataset) return dataset;
  const { storagePath, ...rest } = dataset;
  return rest;
}

// Apply auth middleware to ALL report routes including downloads
router.use(authMiddleware);

// GET /api/reports/:id/download (strictly requires auth + report ownership)
router.get('/:id/download', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.currentUser.id;

    const report = await prisma.reportJob.findUnique({
      where: { id },
      include: { artifact: true }
    });

    if (!report || !report.artifact) {
      return res.status(404).json({ error: { code: 'REPORT_NOT_FOUND', message: 'Report artifact could not be found' } });
    }

    if (report.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this report' } });
    }

    if (report.status !== JOB_STATUS.COMPLETED) {
      return res.status(400).json({ error: { code: 'NOT_READY', message: 'Report is not ready for download' } });
    }

    const artifact = report.artifact;
    const resolvedArtifactPath = path.resolve(artifact.storagePath);
    const reportsRoot = path.resolve(env.REPORTS_STORAGE_DIR);
    if (!resolvedArtifactPath.startsWith(reportsRoot + path.sep)) {
      req.log?.error({ jobId: id }, 'Blocked download outside reports storage directory');
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Invalid report artifact path' } });
    }

    try {
      await stat(resolvedArtifactPath);
    } catch {
      return res.status(404).json({ error: { code: 'FILE_NOT_FOUND', message: 'Artifact file is missing' } });
    }

    const safeFileName = sanitizeDownloadFilename(artifact.fileName);
    res.setHeader('Content-Type', artifact.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const readStream = createReadStream(resolvedArtifactPath);
    readStream.on('error', (err) => {
      req.log.error({ err, jobId: id }, 'Error streaming report artifact');
      if (!res.headersSent) {
        res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to stream report file' } });
      }
    });
    readStream.pipe(res);
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// GET /api/reports/preview
router.get('/preview', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { type, fromDate, toDate, datasetId, templateId, topOrdersLimit } = req.query;

    if (!datasetId || typeof datasetId !== 'string') {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'datasetId query parameter is required' } });
    }

    const dataset = await prisma.dataset.findUnique({ where: { id: datasetId } });
    if (!dataset) {
      return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    }
    if (dataset.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });
    }

    // Multi-chart builder preview mode (when templateId is provided OR type is omitted)
    if (templateId || !type) {
      let layoutConfig: ReportLayoutConfig = DEFAULT_REPORT_LAYOUT_CONFIG;
      let hasExplicitTemplate = false;
      if (templateId && typeof templateId === 'string') {
        const template = await prisma.reportTemplate.findUnique({ where: { id: templateId } });
        if (!template) {
          return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Template not found' } });
        }
        if (template.userId !== userId) {
          return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this template' } });
        }
        hasExplicitTemplate = true;
        try {
          layoutConfig = JSON.parse(template.layoutConfig) as ReportLayoutConfig;
        } catch {
          layoutConfig = DEFAULT_REPORT_LAYOUT_CONFIG;
        }
      }

      // Dynamic CSV dataset preview mode (actual CSV rows + inferred schema + formulas)
      if (dataset.schemaType === SCHEMA_TYPES.DYNAMIC) {
        if (!dataset.storagePath) {
          return res.status(404).json({
            error: { code: 'FILE_NOT_FOUND', message: 'Source CSV file reference is missing for this dataset' },
          });
        }

        const resolvedCsvPath = path.resolve(dataset.storagePath);
        const uploadsRoot = path.resolve(env.UPLOAD_DIR);
        if (!resolvedCsvPath.startsWith(uploadsRoot + path.sep)) {
          req.log?.error({ datasetId }, 'Blocked preview CSV read outside upload directory');
          return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Invalid dataset file path' } });
        }

        try {
          await stat(resolvedCsvPath);
        } catch {
          return res.status(404).json({ error: { code: 'FILE_NOT_FOUND', message: 'Source CSV file is missing' } });
        }

        let schema: DatasetSchemaMetadata | null = null;
        if (dataset.schemaJson) {
          try {
            schema = JSON.parse(dataset.schemaJson) as DatasetSchemaMetadata;
          } catch {
            schema = null;
          }
        }
        if (!schema) {
          const inferred = await inferSchemaFromCsvFile(resolvedCsvPath, {
            previewLimit: 20,
            sampleLimit: Number(process.env.SCHEMA_SAMPLE_LIMIT) || 5000,
            maxRows: Number(process.env.MAX_CSV_ROWS) || CSV_LIMITS.MAX_ROWS,
            maxColumns: CSV_LIMITS.MAX_COLUMNS,
          });
          schema = inferred.schema;
        }

        let rawFormulas: FormulaMetricDefinition[] = [];
        if (dataset.formulasJson) {
          try {
            const parsedF = JSON.parse(dataset.formulasJson);
            if (Array.isArray(parsedF)) rawFormulas = parsedF;
          } catch {
            rawFormulas = [];
          }
        }

        let compiledFormulas: CompiledFormula[] = [];
        let derivedSchemaColumns: DatasetSchemaMetadata['columns'] = [];
        if (rawFormulas.length > 0) {
          const formulaResolution = resolveAndValidateFormulas(schema.columns, rawFormulas);
          if (formulaResolution.valid) {
            compiledFormulas = formulaResolution.ordered;
            derivedSchemaColumns = formulaResolution.derivedColumns;
          }
        }

        const combinedSchema: DatasetSchemaMetadata = {
          ...schema,
          columns: [...schema.columns, ...derivedSchemaColumns],
        };

        const previewLimit = 20;
        const previewRows: Record<string, string>[] = [];
        const formulaSummary: FormulaEvaluationSummary = {
          totalEvaluated: 0,
          errorCount: 0,
          errorsByMetric: {},
          sampleErrors: [],
        };

        const analyticsAcc = new DatasetAnalyticsAccumulator(combinedSchema);
        const preparedLookup =
          compiledFormulas.length > 0 ? createFormulaLookup(schema.columns, compiledFormulas) : undefined;

        const summary = await parseCsvFile(resolvedCsvPath, {
          previewLimit,
          maxRows: Number(process.env.MAX_CSV_ROWS) || CSV_LIMITS.MAX_ROWS,
          maxColumns: CSV_LIMITS.MAX_COLUMNS,
          onRow: (row, rowNumber, isValid) => {
            let rowForAnalytics = row;
            if (compiledFormulas.length > 0) {
              const evalRes = evaluateFormulasForRow(
                row,
                rowNumber,
                schema!.columns,
                compiledFormulas,
                preparedLookup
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

            if (previewRows.length < previewLimit) {
              previewRows.push(rowForAnalytics);
            }
            analyticsAcc.addRow(rowForAnalytics, isValid);
          },
        });

        const analytics = analyticsAcc.buildAnalytics();
        const charts = buildChartSpecs(analytics);
        const formulas = compiledFormulas.map((c) => c.metric);
        const suggestedWidgets = buildDynamicWidgetsFromSchema(combinedSchema, formulas);
        const resolvedLayout: ReportLayoutConfig = hasExplicitTemplate
          ? layoutConfig
          : {
              ...layoutConfig,
              widgets: suggestedWidgets,
            };

        const payload: DynamicBuilderAnalyticsData = {
          mode: 'dynamic',
          datasetId: dataset.id,
          datasetName: dataset.name,
          sourceFileName: dataset.sourceFileName || `${dataset.name}.csv`,
          currency: dataset.currency,
          dateRange: `${summary.totalRows.toLocaleString()} rows • ${combinedSchema.columns.length} columns`,
          schemaStatus: schema.status,
          totalRows: summary.totalRows,
          validRows: summary.validRows,
          invalidRows: summary.invalidRows,
          schema: combinedSchema,
          analytics,
          charts,
          formulas,
          formulaSummary: formulas.length > 0 ? formulaSummary : undefined,
          previewHeaders: combinedSchema.columns.map((c) => c.headerKey),
          previewOriginalHeaders: combinedSchema.columns.map((c) =>
            c.isCalculated ? `${c.originalName} [calc]` : c.originalName
          ),
          previewRows,
          suggestedWidgets,
        };

        return res.json({
          ...payload,
          layoutConfig: resolvedLayout,
        });
      }

      const from = fromDate ? new Date(fromDate as string) : undefined;
      const to = toDate ? new Date(toDate as string) : undefined;
      if (from && isNaN(from.getTime())) {
        return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Invalid fromDate parameter' } });
      }
      if (to && isNaN(to.getTime())) {
        return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Invalid toDate parameter' } });
      }
      if (to) to.setHours(23, 59, 59, 999);

      const analytics = await generateReportAnalytics(datasetId, userId, {
        fromDate: from,
        toDate: to,
        topOrdersLimit: topOrdersLimit ? Number(topOrdersLimit) : 10,
      });

      return res.json({
        mode: 'legacy',
        ...analytics,
        layoutConfig,
      });
    }

    if (!fromDate || !toDate) {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Missing required date query parameters' } });
    }

    const from = new Date(fromDate as string);
    const to = new Date(toDate as string);
    if (isNaN(from.getTime()) || isNaN(to.getTime())) {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Invalid date parameters' } });
    }
    to.setHours(23, 59, 59, 999);

    let data;
    if (type === 'SALES_SUMMARY') {
      data = await generateSalesSummary(from, to, datasetId);
    } else if (type === 'ORDER_ANALYTICS') {
      data = await generateOrderAnalytics(from, to, datasetId);
    } else {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Invalid report type' } });
    }

    res.json(data);
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// POST /api/reports
router.post('/', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const idempotencyKey = req.headers['idempotency-key'] as string | undefined;

    // Validate payload
    const parsed = CreateReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Invalid report parameters' } });
    }

    const { reportType, fromDate, toDate, datasetId, templateId, layoutConfig, config } = parsed.data;

    // Verify dataset ownership
    const dataset = await prisma.dataset.findUnique({
      where: { id: datasetId }
    });

    if (!dataset || dataset.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });
    }

    // Dynamic CSV datasets must use the CSV_REPORT processor (which supports both
    // standard adaptive PDFs and branded custom layoutSnapshots).
    if (dataset.schemaType === SCHEMA_TYPES.DYNAMIC && reportType !== REPORT_TYPES.CSV_REPORT) {
      return res.status(400).json({
        error: {
          code: 'UNSUPPORTED_REPORT_TYPE',
          message: 'Dynamic CSV datasets must use the CSV_REPORT workflow.',
        },
      });
    }

    // Resolve and snapshot layoutConfig (inline > templateId) + verify template & logo ownership
    let resolvedLayoutSnapshot: ReportLayoutConfig | null = null;
    let resolvedTemplateId: string | undefined;

    if (templateId) {
      const template = await prisma.reportTemplate.findUnique({ where: { id: templateId } });
      if (!template) {
        return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Report template not found' } });
      }
      if (template.userId !== userId) {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this template' } });
      }
      resolvedTemplateId = template.id;
      try {
        resolvedLayoutSnapshot = JSON.parse(template.layoutConfig) as ReportLayoutConfig;
      } catch {
        resolvedLayoutSnapshot = null;
      }
    }

    if (layoutConfig) {
      resolvedLayoutSnapshot = layoutConfig;
    }

    if (resolvedLayoutSnapshot?.branding?.logoAssetId) {
      const asset = await prisma.brandAsset.findUnique({
        where: { id: resolvedLayoutSnapshot.branding.logoAssetId },
      });
      if (!asset || asset.userId !== userId) {
        return res.status(403).json({
          error: { code: 'FORBIDDEN', message: 'You do not have access to the specified logo asset' },
        });
      }
    }

    // If schemaOverrides are supplied on report creation, validate server-side and persist
    let activeSchema: DatasetSchemaMetadata | null = null;
    if (dataset.schemaJson) {
      try {
        activeSchema = JSON.parse(dataset.schemaJson) as DatasetSchemaMetadata;
      } catch {
        activeSchema = null;
      }
    }

    if (req.body?.schemaOverrides && typeof req.body.schemaOverrides === 'object') {
      if (!activeSchema) {
        return res.status(400).json({
          error: { code: 'NO_SCHEMA', message: 'Schema metadata not available for this dataset' }
        });
      }
      const validation = applyAndValidateSchemaOverrides(
        activeSchema,
        req.body.schemaOverrides as Record<string, string>
      );
      if (!validation.valid) {
        return res.status(400).json({
          error: { code: 'INVALID_SCHEMA_OVERRIDE', message: validation.errors.join('; ') },
          errors: validation.errors
        });
      }
      activeSchema = validation.updatedSchema;
      await prisma.dataset.update({
        where: { id: dataset.id },
        data: {
          schemaJson: JSON.stringify(activeSchema),
          schemaStatus: activeSchema.status
        }
      });
    }

    // Snapshot and validate calculated metric formulas into job config so active jobs stay immutable
    let snapshotFormulas: FormulaMetricDefinition[] = [];
    if (config?.formulas) {
      snapshotFormulas = config.formulas;
    } else if (dataset.formulasJson) {
      try {
        const parsedFormulas = JSON.parse(dataset.formulasJson);
        if (Array.isArray(parsedFormulas)) snapshotFormulas = parsedFormulas;
      } catch {
        snapshotFormulas = [];
      }
    }

    if (snapshotFormulas.length > 0 && activeSchema) {
      const formulaCheck = resolveAndValidateFormulas(activeSchema.columns, snapshotFormulas);
      if (!formulaCheck.valid) {
        return res.status(400).json({
          error: {
            code: 'INVALID_FORMULA',
            message: formulaCheck.issues.map((i) => i.message).join('; ')
          },
          issues: formulaCheck.issues
        });
      }
      snapshotFormulas = formulaCheck.ordered.map((o) => o.metric);
    }

    // Validate selectedColumnIds against actual dataset schema columns
    let validatedConfig = config;
    if (config?.selectedColumnIds && activeSchema) {
      const validIds = new Set(activeSchema.columns.map((c) => c.id));
      const filteredIds = config.selectedColumnIds.filter((id) => validIds.has(id));
      if (filteredIds.length === 0) {
        return res.status(400).json({
          error: { code: 'INVALID_CONFIG', message: 'At least one valid dataset column must be selected' }
        });
      }
      validatedConfig = { ...config, selectedColumnIds: filteredIds };
    }
    if (snapshotFormulas.length > 0) {
      validatedConfig = { ...(validatedConfig || {}), formulas: snapshotFormulas };
    }

    // Set toDate to end of day to include all data on the last day (legacy date-filtered reports)
    const now = new Date();
    const resolvedFromDate = fromDate ? new Date(fromDate) : now;
    const resolvedToDate = toDate ? new Date(toDate) : now;
    if (toDate) {
      resolvedToDate.setHours(23, 59, 59, 999);
    }

    // Check idempotency
    if (idempotencyKey) {
      const existingJob = await prisma.reportJob.findFirst({
        where: { idempotencyKey, userId }
      });
      if (existingJob) {
        return res.status(200).json({ jobId: existingJob.id, status: existingJob.status });
      }
    }

    // Create report job in DB (with immutable layoutSnapshot when custom layout/template used)
    const reportJob = await prisma.reportJob.create({
      data: {
        userId,
        datasetId,
        templateId: resolvedTemplateId,
        reportType,
        fromDate: resolvedFromDate,
        toDate: resolvedToDate,
        idempotencyKey,
        configJson: validatedConfig ? JSON.stringify(validatedConfig) : undefined,
        layoutSnapshot: resolvedLayoutSnapshot ? JSON.stringify(resolvedLayoutSnapshot) : undefined,
      }
    });

    // Enqueue job in BullMQ with stable jobId to prevent duplicate jobs
    await reportQueue.add('generate-report', { jobId: reportJob.id }, { jobId: reportJob.id });
    req.log.info({ jobId: reportJob.id, datasetId, reportType }, 'Report job queued');

    res.status(202).json({ jobId: reportJob.id, status: JOB_STATUS.QUEUED });
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// GET /api/reports
router.get('/', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { status, type, search, sort = 'newest', fromDate, toDate, page = '1', limit = '10' } = req.query;

    // Validate pagination
    const parsedPagination = PaginationSchema.safeParse({ page, limit });
    if (!parsedPagination.success) {
      return res.status(400).json({ error: { code: 'INVALID_PAGINATION', message: 'Invalid pagination parameters' } });
    }
    const pagination = parsedPagination.data;
    const skip = (pagination.page - 1) * pagination.limit;
    
    const where: any = { userId };
    const allowedStatuses = new Set(['ALL', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED']);
    const allowedTypes = new Set(['ALL', 'SALES_SUMMARY', 'ORDER_ANALYTICS', 'CSV_REPORT']);

    if (status !== undefined) {
      if (typeof status !== 'string' || !allowedStatuses.has(status)) {
        return res.status(400).json({ error: { code: 'INVALID_FILTER', message: 'Invalid status filter' } });
      }
      if (status !== 'ALL') where.status = status;
    }
    if (type !== undefined) {
      if (typeof type !== 'string' || !allowedTypes.has(type)) {
        return res.status(400).json({ error: { code: 'INVALID_FILTER', message: 'Invalid report type filter' } });
      }
      if (type !== 'ALL') where.reportType = type;
    }

    if (fromDate || toDate) {
      where.createdAt = {};
      if (fromDate) {
        const from = new Date(fromDate as string);
        if (isNaN(from.getTime())) {
          return res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid fromDate query parameter' } });
        }
        where.createdAt.gte = from;
      }
      if (toDate) {
        const to = new Date(toDate as string);
        if (isNaN(to.getTime())) {
          return res.status(400).json({ error: { code: 'INVALID_DATE', message: 'Invalid toDate query parameter' } });
        }
        to.setHours(23, 59, 59, 999);
        where.createdAt.lte = to;
      }
    }

    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      where.OR = [
        { reportType: { contains: q } },
        { dataset: { name: { contains: q } } }
      ];
    }

    const orderBy: any = sort === 'oldest' ? { createdAt: 'asc' } : { createdAt: 'desc' };

    const [reports, total] = await Promise.all([
      prisma.reportJob.findMany({
        where,
        include: { dataset: true, artifact: true },
        orderBy,
        skip,
        take: pagination.limit
      }),
      prisma.reportJob.count({ where })
    ]);

    res.json({
      data: reports.map((r) => ({
        ...r,
        dataset: sanitizeDatasetResponse(r.dataset),
        artifact: r.artifact ? { ...r.artifact, storagePath: undefined } : null,
      })),
      total,
      page: pagination.page,
      limit: pagination.limit,
    });
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// DELETE /api/reports/:id
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id } = req.params;

    const report = await prisma.reportJob.findUnique({
      where: { id },
      include: { artifact: true }
    });

    if (!report) {
      return res.status(404).json({ error: { code: 'REPORT_NOT_FOUND', message: 'Report could not be found' } });
    }

    if (report.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this report' } });
    }

    const artifactStoragePath = report.artifact?.storagePath;

    await prisma.$transaction([
      prisma.reportArtifact.deleteMany({ where: { jobId: id } }),
      prisma.reportJob.delete({ where: { id } }),
    ]);

    // Delete artifact file from disk best-effort after DB transaction succeeds
    if (artifactStoragePath) {
      try {
        const reportsRoot = path.resolve(env.REPORTS_STORAGE_DIR);
        const resolvedPath = path.resolve(artifactStoragePath);
        if (resolvedPath.startsWith(reportsRoot + path.sep)) {
          const fs = await import('fs/promises');
          await fs.unlink(resolvedPath).catch(() => {});
        }
      } catch {
        // Ignore file delete errors
      }
    }

    res.json({ success: true, message: 'Report deleted successfully' });
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// GET /api/reports/:id
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id } = req.params;

    const report = await prisma.reportJob.findUnique({
      where: { id },
      include: { artifact: true, dataset: true }
    });

    if (!report) {
      return res.status(404).json({ error: { code: 'REPORT_NOT_FOUND', message: 'Report could not be found' } });
    }

    if (report.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this report' } });
    }

    res.json({
      id: report.id,
      reportType: report.reportType,
      status: report.status,
      progress: report.progress,
      createdAt: report.createdAt,
      startedAt: report.startedAt,
      completedAt: report.completedAt,
      errorMessage: report.errorMessage,
      rowsProcessed: report.rowsProcessed,
      durationMs: report.durationMs,
      peakHeapMB: report.peakHeapMB,
      dataset: sanitizeDatasetResponse(report.dataset),
      downloadAvailable: report.status === JOB_STATUS.COMPLETED && !!report.artifactId
    });
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// POST /api/reports/:id/retry
router.post('/:id/retry', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id } = req.params;

    const report = await prisma.reportJob.findUnique({
      where: { id }
    });

    if (!report) {
      return res.status(404).json({ error: { code: 'REPORT_NOT_FOUND', message: 'Report could not be found' } });
    }

    if (report.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this report' } });
    }

    if (report.status !== JOB_STATUS.FAILED) {
      return res.status(400).json({ error: { code: 'INVALID_STATE', message: 'Only failed reports can be retried' } });
    }

    // Re-queue the job and reset status
    await prisma.reportJob.update({
      where: { id },
      data: {
        status: JOB_STATUS.QUEUED,
        progress: 0,
        errorMessage: null
      }
    });

    await reportQueue.add(
      'generate-report',
      { jobId: report.id },
      { jobId: `${report.id}-retry-${report.attempts + 1}` }
    );

    res.json({ jobId: report.id, status: JOB_STATUS.QUEUED });
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

export default router;
