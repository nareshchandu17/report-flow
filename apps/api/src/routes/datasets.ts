import { Router, Request, Response } from 'express';
import { prisma } from 'database';
import {
  CSV_LIMITS,
  CsvValidationError,
  DatasetSchemaMetadata,
  FormulaMetricDefinition,
  FormulaMetricSchema,
  JOB_STATUS,
  REPORT_TYPES,
  SCHEMA_TYPES,
  SchemaInferenceAccumulator,
  applyAndValidateSchemaOverrides,
  evaluateFormulasForRow,
  inferSchemaFromCsvFile,
  parseCsvFile,
  parseCsvString,
  resolveAndValidateFormulas,
} from 'shared';
import { authMiddleware } from '../middleware/auth';
import { env } from '../config/env';
import { reportQueue } from '../queue';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { randomUUID } from 'crypto';
import { z } from 'zod';

const LEGACY_ORDER_STATUSES = [
  'COMPLETED',
  'PENDING',
  'CANCELLED',
  'REFUNDED',
  'FAILED',
  'PROCESSING',
] as const;

const LegacyOrderRowSchema = z.object({
  customerName: z.string().trim().min(1).max(200),
  amount: z.number().finite('Amount must be a finite number').min(0, 'Amount must be non-negative'),
  status: z.enum(LEGACY_ORDER_STATUSES),
  createdAt: z.date().refine((d) => !isNaN(d.getTime()), 'Invalid order date'),
});

const router = Router();
router.use(authMiddleware);

const UPLOAD_DIR = env.UPLOAD_DIR;

function assertSafeUploadPath(filePath: string): string {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    throw new Error('Dataset source path is outside the allowed upload directory');
  }
  return resolved;
}

const MAX_FILE_SIZE_BYTES = Number(process.env.MAX_CSV_SIZE_BYTES) || CSV_LIMITS.MAX_FILE_SIZE_BYTES;
const MAX_ROWS = Number(process.env.MAX_CSV_ROWS) || CSV_LIMITS.MAX_ROWS;
const SCHEMA_SAMPLE_LIMIT = Number(process.env.SCHEMA_SAMPLE_LIMIT) || 5000;
const DEFAULT_PREVIEW_SAMPLE_ROWS = 15;

const storage = multer.diskStorage({
  destination: async (_req, _file, cb) => {
    try {
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
      cb(null, UPLOAD_DIR);
    } catch (err) {
      cb(err as Error, UPLOAD_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const safeExt = path.extname(file.originalname || '.csv').toLowerCase() === '.csv' ? '.csv' : '.csv';
    cb(null, `${randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const allowedMimes = ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream'];
    if (name.endsWith('.csv') && allowedMimes.includes(mime)) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files (.csv) are supported'));
    }
  },
});

function parseStoredSchema(schemaJson?: string | null): DatasetSchemaMetadata | null {
  if (!schemaJson) return null;
  try {
    return JSON.parse(schemaJson) as DatasetSchemaMetadata;
  } catch {
    return null;
  }
}

function parseStoredFormulas(formulasJson?: string | null): FormulaMetricDefinition[] {
  if (!formulasJson) return [];
  try {
    const parsed = JSON.parse(formulasJson);
    return Array.isArray(parsed) ? (parsed as FormulaMetricDefinition[]) : [];
  } catch {
    return [];
  }
}

function formatDataset(dataset: any) {
  let columns: string[] = [];
  if (dataset.columnsJson) {
    try {
      columns = JSON.parse(dataset.columnsJson);
    } catch {
      columns = [];
    }
  }
  const { storagePath: _storagePath, ...safeDataset } = dataset;
  return {
    ...safeDataset,
    columns,
    schema: parseStoredSchema(dataset.schemaJson),
    formulas: parseStoredFormulas(dataset.formulasJson),
  };
}

function handleCsvError(res: Response, error: unknown, req: Request) {
  if (error instanceof CsvValidationError) {
    return res.status(400).json({
      error: {
        code: error.code,
        message: error.message,
      },
      details: error.details,
    });
  }
  req.log.error(error);
  return res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' },
  });
}

// GET /api/datasets
router.get('/', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const datasets = await prisma.dataset.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(datasets.map(formatDataset));
  } catch (error) {
    req.log.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// POST /api/datasets/upload-file
// Streams multipart CSV directly to disk, validates dynamically, infers column schema,
// persists Dataset referencing file path + schema metadata, and optionally enqueues CSV_REPORT.
router.post('/upload-file', (req: Request, res: Response, next) => {
  upload.single('file')(req, res, (err: any) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          error: {
            code: 'FILE_TOO_LARGE',
            message: `CSV file exceeds maximum size limit (${Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB)`,
          },
        });
      }
      return res.status(400).json({
        error: { code: 'INVALID_FILE', message: err.message || 'Invalid file upload' },
      });
    }
    next();
  });
}, async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({
      error: { code: 'INVALID_INPUT', message: 'A CSV file is required (field name: "file")' },
    });
  }

  try {
    const userId = req.currentUser.id;
    const originalName = file.originalname || 'dataset.csv';
    const rawDatasetName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const datasetName = rawDatasetName || path.basename(originalName, path.extname(originalName)) || 'Uploaded CSV';
    const currency = typeof req.body?.currency === 'string' && req.body.currency.trim()
      ? req.body.currency.trim().toUpperCase()
      : 'USD';
    const generateReport = req.body?.generateReport === 'true' || req.body?.generateReport === true;

    const { parseSummary: summary, schema } = await inferSchemaFromCsvFile(file.path, {
      previewLimit: DEFAULT_PREVIEW_SAMPLE_ROWS,
      sampleLimit: SCHEMA_SAMPLE_LIMIT,
      maxRows: MAX_ROWS,
      maxColumns: CSV_LIMITS.MAX_COLUMNS,
    });

    const dataset = await prisma.dataset.create({
      data: {
        userId,
        name: datasetName,
        currency,
        rowCount: summary.totalRows,
        invalidRowCount: summary.invalidRows,
        sourceFileName: originalName,
        storagePath: file.path,
        fileSize: file.size,
        columnsJson: JSON.stringify(summary.headers),
        schemaJson: JSON.stringify(schema),
        schemaStatus: schema.status,
        schemaType: SCHEMA_TYPES.DYNAMIC,
      },
    });

    let job: { id: string; status: string } | undefined;
    if (generateReport) {
      const now = new Date();
      const reportJob = await prisma.reportJob.create({
        data: {
          userId,
          datasetId: dataset.id,
          reportType: REPORT_TYPES.CSV_REPORT,
          fromDate: now,
          toDate: now,
          status: JOB_STATUS.QUEUED,
          idempotencyKey: typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key']
            : undefined,
        },
      });

      // Pass only jobId reference through Redis with stable BullMQ jobId
      try {
        await reportQueue.add('generate-report', { jobId: reportJob.id }, { jobId: reportJob.id });
      } catch (queueErr) {
        await prisma.$transaction([
          prisma.reportJob.deleteMany({ where: { id: reportJob.id } }),
          prisma.dataset.deleteMany({ where: { id: dataset.id } }),
        ]).catch(() => {});
        throw queueErr;
      }
      req.log.info({ jobId: reportJob.id, datasetId: dataset.id, rows: summary.totalRows }, 'CSV uploaded and report job queued');
      job = { id: reportJob.id, status: JOB_STATUS.QUEUED };
    }

    res.status(generateReport ? 202 : 200).json({
      dataset: formatDataset(dataset),
      schema,
      summary: {
        headers: summary.headers,
        originalHeaders: summary.originalHeaders,
        duplicateHeaders: summary.duplicateHeaders,
        columnCount: summary.columnCount,
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        invalidRows: summary.invalidRows,
        emptyLinesSkipped: summary.emptyLinesSkipped,
        sampleRows: summary.sampleRows,
        invalidRowDetails: summary.invalidRowDetails,
      },
      jobId: job?.id,
      status: job?.status,
    });
  } catch (error) {
    await fs.unlink(file.path).catch(() => {});
    return handleCsvError(res, error, req);
  }
});

// GET /api/datasets/:id/schema
// Returns dataset schema metadata + limited sample records (never the entire dataset).
router.get('/:id/schema', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id } = req.params;
    const requestedLimit = parseInt(String(req.query.sampleLimit || DEFAULT_PREVIEW_SAMPLE_ROWS), 10);
    const sampleLimit = isNaN(requestedLimit)
      ? DEFAULT_PREVIEW_SAMPLE_ROWS
      : Math.max(1, Math.min(20, requestedLimit));

    const dataset = await prisma.dataset.findUnique({ where: { id } });
    if (!dataset) {
      return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    }
    if (dataset.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });
    }

    if (!dataset.storagePath) {
      return res.status(400).json({
        error: { code: 'NO_SOURCE_FILE', message: 'Dataset does not have an associated CSV file' },
      });
    }

    const safeSourcePath = assertSafeUploadPath(dataset.storagePath);
    let schema = parseStoredSchema(dataset.schemaJson);
    let sampleRows: Record<string, string>[] = [];
    let totalRows = dataset.rowCount;
    let totalColumns = schema?.columns.length ?? 0;

    if (!schema) {
      const inferred = await inferSchemaFromCsvFile(safeSourcePath, {
        previewLimit: sampleLimit,
        sampleLimit: SCHEMA_SAMPLE_LIMIT,
        maxRows: MAX_ROWS,
        maxColumns: CSV_LIMITS.MAX_COLUMNS,
      });
      schema = inferred.schema;
      sampleRows = inferred.parseSummary.sampleRows;
      totalRows = inferred.parseSummary.totalRows;
      totalColumns = inferred.parseSummary.columnCount;

      await prisma.dataset.update({
        where: { id: dataset.id },
        data: {
          schemaJson: JSON.stringify(schema),
          schemaStatus: schema.status,
          rowCount: totalRows,
          invalidRowCount: inferred.parseSummary.invalidRows,
          columnsJson: JSON.stringify(inferred.parseSummary.headers),
        },
      });
    } else {
      const previewSummary = await parseCsvFile(safeSourcePath, {
        previewLimit: sampleLimit,
        maxRows: MAX_ROWS,
        maxColumns: CSV_LIMITS.MAX_COLUMNS,
      });
      sampleRows = previewSummary.sampleRows;
      totalRows = previewSummary.totalRows;
      totalColumns = previewSummary.columnCount;
    }

    res.json({
      datasetId: dataset.id,
      datasetName: dataset.name,
      fileName: dataset.sourceFileName || `${dataset.name}.csv`,
      totalRows,
      totalColumns,
      schemaStatus: schema.status,
      schema,
      sampleRows,
    });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// PATCH /api/datasets/:id/schema
// Validates and persists user column type overrides for a dataset.
router.patch('/:id/schema', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id } = req.params;
    const { overrides } = req.body;

    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      return res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'Request body must include an "overrides" object' },
      });
    }

    const dataset = await prisma.dataset.findUnique({ where: { id } });
    if (!dataset) {
      return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    }
    if (dataset.userId !== userId) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });
    }

    let currentSchema = parseStoredSchema(dataset.schemaJson);
    if (!currentSchema) {
      if (!dataset.storagePath) {
        return res.status(400).json({
          error: { code: 'NO_SOURCE_FILE', message: 'Dataset does not have an associated CSV file for schema detection' },
        });
      }
      const inferred = await inferSchemaFromCsvFile(dataset.storagePath, {
        previewLimit: DEFAULT_PREVIEW_SAMPLE_ROWS,
        sampleLimit: SCHEMA_SAMPLE_LIMIT,
      });
      currentSchema = inferred.schema;
    }

    const validation = applyAndValidateSchemaOverrides(currentSchema, overrides as Record<string, string>);
    if (!validation.valid) {
      return res.status(400).json({
        error: {
          code: 'INVALID_SCHEMA_OVERRIDE',
          message: validation.errors.join('; '),
        },
        errors: validation.errors,
      });
    }

    const updatedDataset = await prisma.dataset.update({
      where: { id: dataset.id },
      data: {
        schemaJson: JSON.stringify(validation.updatedSchema),
        schemaStatus: validation.updatedSchema.status,
      },
    });

    res.json({
      dataset: formatDataset(updatedDataset),
      schema: validation.updatedSchema,
      warnings: validation.warnings,
    });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// --- Phase 4: Calculated Metric / Formula APIs ---

// GET /api/datasets/:id/formulas
router.get('/:id/formulas', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const dataset = await prisma.dataset.findUnique({ where: { id: req.params.id } });
    if (!dataset) return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    if (dataset.userId !== userId) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });

    res.json({ formulas: parseStoredFormulas(dataset.formulasJson) });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// POST /api/datasets/:id/formulas/validate
router.post('/:id/formulas/validate', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const dataset = await prisma.dataset.findUnique({ where: { id: req.params.id } });
    if (!dataset) return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    if (dataset.userId !== userId) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });

    const schema = parseStoredSchema(dataset.schemaJson);
    if (!schema) return res.status(400).json({ error: { code: 'NO_SCHEMA', message: 'Schema not detected for this dataset' } });

    const existing = parseStoredFormulas(dataset.formulasJson);
    let candidateList: FormulaMetricDefinition[];
    if (Array.isArray(req.body?.formulas)) {
      candidateList = req.body.formulas;
    } else if (req.body?.name && req.body?.expression) {
      const parsed = FormulaMetricSchema.safeParse({
        id: req.body.id || 'temp-validate-id',
        name: req.body.name,
        expression: req.body.expression,
        description: req.body.description,
      });
      if (!parsed.success) {
        return res.status(400).json({ valid: false, issues: parsed.error.issues.map((i) => ({ code: 'INVALID_INPUT', message: i.message })) });
      }
      candidateList = [...existing.filter((f) => f.id !== parsed.data.id), parsed.data];
    } else {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Provide formulas array or { name, expression }' } });
    }

    const result = resolveAndValidateFormulas(schema.columns, candidateList);
    if (!result.valid) {
      return res.status(400).json({ valid: false, issues: result.issues });
    }

    res.json({
      valid: true,
      issues: [],
      orderedMetrics: result.ordered.map((o) => ({
        id: o.metric.id,
        name: o.metric.name,
        expression: o.metric.expression,
        resultType: o.inferredType,
      })),
    });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// POST /api/datasets/:id/formulas/preview
router.post('/:id/formulas/preview', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const dataset = await prisma.dataset.findUnique({ where: { id: req.params.id } });
    if (!dataset) return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    if (dataset.userId !== userId) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });
    if (!dataset.storagePath) return res.status(400).json({ error: { code: 'NO_SOURCE_FILE', message: 'Dataset has no source CSV file' } });

    const schema = parseStoredSchema(dataset.schemaJson);
    if (!schema) return res.status(400).json({ error: { code: 'NO_SCHEMA', message: 'Schema not detected for this dataset' } });

    const candidateList: FormulaMetricDefinition[] = Array.isArray(req.body?.formulas)
      ? req.body.formulas
      : parseStoredFormulas(dataset.formulasJson);

    const resolution = resolveAndValidateFormulas(schema.columns, candidateList);
    if (!resolution.valid) {
      return res.status(400).json({ valid: false, issues: resolution.issues });
    }

    const sampleLimit = Math.max(1, Math.min(20, Number(req.body?.sampleLimit) || 10));
    const safeSourcePath = assertSafeUploadPath(dataset.storagePath);
    const parseRes = await parseCsvFile(safeSourcePath, { previewLimit: sampleLimit });

    const previewRows: Record<string, string>[] = [];
    const errors: any[] = [];
    parseRes.sampleRows.forEach((row, i) => {
      const evaluated = evaluateFormulasForRow(row, i + 1, schema.columns, resolution.ordered);
      previewRows.push(evaluated.augmentedRow);
      errors.push(...evaluated.errors);
    });

    res.json({
      valid: true,
      orderedMetrics: resolution.ordered.map((o) => ({
        id: o.metric.id,
        name: o.metric.name,
        expression: o.metric.expression,
        resultType: o.inferredType,
        headerKey: `__calc_${o.metric.name}`,
      })),
      sampleRows: previewRows,
      errors,
    });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// POST /api/datasets/:id/formulas (create a calculated metric)
router.post('/:id/formulas', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const dataset = await prisma.dataset.findUnique({ where: { id: req.params.id } });
    if (!dataset) return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    if (dataset.userId !== userId) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });

    const schema = parseStoredSchema(dataset.schemaJson);
    if (!schema) return res.status(400).json({ error: { code: 'NO_SCHEMA', message: 'Schema not detected for this dataset' } });

    const parsed = FormulaMetricSchema.safeParse({
      id: req.body?.id || randomUUID(),
      name: req.body?.name,
      expression: req.body?.expression,
      description: req.body?.description,
    });
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: 'INVALID_FORMULA', message: parsed.error.issues.map((i) => i.message).join('; ') },
      });
    }

    const existing = parseStoredFormulas(dataset.formulasJson);
    const updatedList = [...existing, parsed.data];
    const resolution = resolveAndValidateFormulas(schema.columns, updatedList);
    if (!resolution.valid) {
      return res.status(400).json({
        error: { code: 'INVALID_FORMULA', message: resolution.issues.map((i) => i.message).join('; ') },
        issues: resolution.issues,
      });
    }

    const persisted = resolution.ordered.map((o) => o.metric);
    await prisma.dataset.update({
      where: { id: dataset.id },
      data: { formulasJson: JSON.stringify(persisted) },
    });

    const created = persisted.find((m) => m.id === parsed.data.id)!;
    res.status(201).json({ formula: created, formulas: persisted });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// PUT /api/datasets/:id/formulas/:formulaId (update a calculated metric)
router.put('/:id/formulas/:formulaId', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id, formulaId } = req.params;
    const dataset = await prisma.dataset.findUnique({ where: { id } });
    if (!dataset) return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    if (dataset.userId !== userId) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });

    const schema = parseStoredSchema(dataset.schemaJson);
    if (!schema) return res.status(400).json({ error: { code: 'NO_SCHEMA', message: 'Schema not detected for this dataset' } });

    const existing = parseStoredFormulas(dataset.formulasJson);
    if (!existing.some((f) => f.id === formulaId)) {
      return res.status(404).json({ error: { code: 'FORMULA_NOT_FOUND', message: 'Calculated metric not found' } });
    }

    const parsed = FormulaMetricSchema.safeParse({
      id: formulaId,
      name: req.body?.name,
      expression: req.body?.expression,
      description: req.body?.description,
    });
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: 'INVALID_FORMULA', message: parsed.error.issues.map((i) => i.message).join('; ') },
      });
    }

    const updatedList = existing.map((f) => (f.id === formulaId ? parsed.data : f));
    const resolution = resolveAndValidateFormulas(schema.columns, updatedList);
    if (!resolution.valid) {
      return res.status(400).json({
        error: { code: 'INVALID_FORMULA', message: resolution.issues.map((i) => i.message).join('; ') },
        issues: resolution.issues,
      });
    }

    const persisted = resolution.ordered.map((o) => o.metric);
    await prisma.dataset.update({
      where: { id: dataset.id },
      data: { formulasJson: JSON.stringify(persisted) },
    });

    res.json({ formula: persisted.find((m) => m.id === formulaId), formulas: persisted });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// DELETE /api/datasets/:id/formulas/:formulaId
router.delete('/:id/formulas/:formulaId', async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    const { id, formulaId } = req.params;
    const dataset = await prisma.dataset.findUnique({ where: { id } });
    if (!dataset) return res.status(404).json({ error: { code: 'DATASET_NOT_FOUND', message: 'Dataset not found' } });
    if (dataset.userId !== userId) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this dataset' } });

    const existing = parseStoredFormulas(dataset.formulasJson);
    const remaining = existing.filter((f) => f.id !== formulaId);
    if (remaining.length === existing.length) {
      return res.status(404).json({ error: { code: 'FORMULA_NOT_FOUND', message: 'Calculated metric not found' } });
    }

    const schema = parseStoredSchema(dataset.schemaJson);
    if (schema && remaining.length > 0) {
      const resolution = resolveAndValidateFormulas(schema.columns, remaining);
      if (!resolution.valid) {
        return res.status(400).json({
          error: {
            code: 'FORMULA_IN_USE',
            message: `Cannot delete metric because another metric depends on it: ${resolution.issues.map((i) => i.message).join('; ')}`,
          },
          issues: resolution.issues,
        });
      }
    }

    await prisma.dataset.update({
      where: { id: dataset.id },
      data: { formulasJson: JSON.stringify(remaining) },
    });

    res.json({ success: true, formulas: remaining });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// POST /api/datasets/upload
// Schema-agnostic CSV preview/validation endpoint (accepts JSON { csvData }).
router.post('/upload', async (req: Request, res: Response) => {
  try {
    const { csvData } = req.body;

    if (typeof csvData !== 'string') {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'CSV data is required' } });
    }

    const bufferedRows: Record<string, string>[] = [];
    const summary = await parseCsvString(csvData, {
      previewLimit: DEFAULT_PREVIEW_SAMPLE_ROWS,
      maxRows: MAX_ROWS,
      maxColumns: CSV_LIMITS.MAX_COLUMNS,
      onRow: (row) => {
        if (bufferedRows.length < SCHEMA_SAMPLE_LIMIT) {
          bufferedRows.push(row);
        }
      },
    });

    const accumulator = new SchemaInferenceAccumulator(summary.headers, summary.originalHeaders, {
      sampleLimit: SCHEMA_SAMPLE_LIMIT,
    });
    for (const row of bufferedRows) {
      accumulator.addRow(row);
    }
    const schema = accumulator.buildMetadata();

    res.json({
      rowCount: summary.totalRows,
      validRowCount: summary.validRows,
      invalidRowCount: summary.invalidRows,
      emptyLinesSkipped: summary.emptyLinesSkipped,
      columnCount: summary.columnCount,
      columns: summary.headers,
      originalHeaders: summary.originalHeaders,
      duplicateHeaders: summary.duplicateHeaders,
      sampleRows: summary.sampleRows,
      invalidRowDetails: summary.invalidRowDetails,
      schema,
      currency: 'USD',
    });
  } catch (error) {
    return handleCsvError(res, error, req);
  }
});

// POST /api/datasets/create
// Creates a dynamic dataset (persists CSV file to disk + inferred schema metadata).
// If explicit legacy columnMapping is provided, preserves legacy Order import compatibility.
router.post('/create', async (req: Request, res: Response) => {
  let savedFilePath: string | null = null;
  try {
    const userId = req.currentUser.id;
    const { name, currency = 'USD', csvData, sourceFileName, columnMapping } = req.body;

    if (!name || typeof csvData !== 'string') {
      return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Missing required fields' } });
    }

    const bufferedRows: Record<string, string>[] = [];
    const summary = await parseCsvString(csvData, {
      previewLimit: DEFAULT_PREVIEW_SAMPLE_ROWS,
      maxRows: MAX_ROWS,
      maxColumns: CSV_LIMITS.MAX_COLUMNS,
      onRow: (row) => {
        if (bufferedRows.length < SCHEMA_SAMPLE_LIMIT) {
          bufferedRows.push(row);
        }
      },
    });

    // Legacy Order import path only when explicit columnMapping is provided
    if (
      columnMapping &&
      typeof columnMapping === 'object' &&
      columnMapping.date &&
      columnMapping.amount &&
      columnMapping.status
    ) {
      const legacyRows: Record<string, string>[] = [];
      await parseCsvString(csvData, {
        previewLimit: 0,
        maxRows: MAX_ROWS,
        onRow: (row) => legacyRows.push(row),
      });

      if (legacyRows.length > 10_000) {
        return res.status(400).json({
          error: { code: 'CSV_TOO_LARGE', message: 'Legacy order import exceeds maximum row limit (10,000)' },
        });
      }

      const orders: Array<{ customerName: string; amount: number; status: string; createdAt: Date }> = [];
      const rowErrors: string[] = [];
      for (let i = 0; i < legacyRows.length; i++) {
        const row = legacyRows[i];
        const rawAmount = String(row[columnMapping.amount] ?? '').trim().replace(/,/g, '');
        const parsedAmount = rawAmount === '' ? NaN : Number(rawAmount);
        const rawStatus = String(row[columnMapping.status] ?? '').trim().toUpperCase();
        const rawDate = String(row[columnMapping.date] ?? '').trim();
        const parsedDate = rawDate === '' ? new Date('invalid') : new Date(rawDate);
        const rawCustomer =
          (columnMapping.customerName && String(row[columnMapping.customerName] ?? '').trim()) || 'Unknown';

        const validated = LegacyOrderRowSchema.safeParse({
          customerName: rawCustomer,
          amount: parsedAmount,
          status: rawStatus,
          createdAt: parsedDate,
        });
        if (!validated.success) {
          if (rowErrors.length < 10) {
            rowErrors.push(
              `Row ${i + 1}: ${validated.error.issues.map((iss) => `${iss.path.join('.')} ${iss.message}`).join(', ')}`
            );
          }
          continue;
        }
        orders.push(validated.data);
      }

      if (rowErrors.length > 0) {
        return res.status(400).json({
          error: {
            code: 'INVALID_ORDER_ROW',
            message: `Invalid legacy order row(s): ${rowErrors.join('; ')}`,
          },
          errors: rowErrors,
        });
      }

      const dataset = await prisma.$transaction(async (tx) => {
        const created = await tx.dataset.create({
          data: {
            userId,
            name,
            currency,
            rowCount: legacyRows.length,
            invalidRowCount: summary.invalidRows,
            sourceFileName: sourceFileName || `${name}.csv`,
            columnsJson: JSON.stringify(summary.headers),
            schemaType: SCHEMA_TYPES.LEGACY,
          },
        });

        const batchSize = 100;
        for (let i = 0; i < orders.length; i += batchSize) {
          const batch = orders.slice(i, i + batchSize).map((o) => ({
            ...o,
            datasetId: created.id,
          }));
          await tx.order.createMany({ data: batch });
        }

        return created;
      });

      return res.json({
        dataset: formatDataset(dataset),
        importedCount: orders.length,
      });
    }

    // Dynamic schema-agnostic path: persist raw CSV to disk, infer schema, store reference
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    savedFilePath = path.join(UPLOAD_DIR, `${randomUUID()}.csv`);
    await fs.writeFile(savedFilePath, csvData, 'utf8');
    const fileStats = await fs.stat(savedFilePath);

    const accumulator = new SchemaInferenceAccumulator(summary.headers, summary.originalHeaders, {
      sampleLimit: SCHEMA_SAMPLE_LIMIT,
    });
    for (const row of bufferedRows) {
      accumulator.addRow(row);
    }
    const schema = accumulator.buildMetadata();

    const dataset = await prisma.dataset.create({
      data: {
        userId,
        name,
        currency,
        rowCount: summary.totalRows,
        invalidRowCount: summary.invalidRows,
        sourceFileName: sourceFileName || `${name}.csv`,
        storagePath: savedFilePath,
        fileSize: fileStats.size,
        columnsJson: JSON.stringify(summary.headers),
        schemaJson: JSON.stringify(schema),
        schemaStatus: schema.status,
        schemaType: SCHEMA_TYPES.DYNAMIC,
      },
    });

    return res.json({
      dataset: formatDataset(dataset),
      importedCount: summary.totalRows,
      validRowCount: summary.validRows,
      invalidRowCount: summary.invalidRows,
      columns: summary.headers,
      duplicateHeaders: summary.duplicateHeaders,
      schema,
    });
  } catch (error) {
    if (savedFilePath) {
      await fs.unlink(savedFilePath).catch(() => {});
    }
    return handleCsvError(res, error, req);
  }
});

export default router;
