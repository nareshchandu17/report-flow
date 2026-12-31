import { prisma } from 'database';
import {
  JOB_STATUS,
  REPORT_TYPES,
  SCHEMA_TYPES,
  evaluateFormulasForRow,
  inferSchemaFromCsvFile,
  resolveAndValidateFormulas,
} from 'shared';
import processor from '../processor';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

describe('Phase 4: Formula Engine & Worker/PDF Pipeline', () => {
  let testUserId: string;
  let tmpDir: string;
  const createdDatasetIds: string[] = [];
  const createdArtifactPaths: string[] = [];

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-phase4-'));
    const user = await prisma.user.create({
      data: { name: 'Phase 4 Worker User', email: `p4-worker-${Date.now()}@example.com`, password: 'hash' },
    });
    testUserId = user.id;
  });

  afterAll(async () => {
    for (const p of createdArtifactPaths) await fs.unlink(p).catch(() => {});
    if (createdDatasetIds.length > 0) {
      const jobs = await prisma.reportJob.findMany({ where: { datasetId: { in: createdDatasetIds } } });
      const jobIds = jobs.map((j) => j.id);
      if (jobIds.length > 0) {
        await prisma.reportArtifact.deleteMany({ where: { jobId: { in: jobIds } } });
        await prisma.reportJob.deleteMany({ where: { id: { in: jobIds } } });
      }
      await prisma.dataset.deleteMany({ where: { id: { in: createdDatasetIds } } });
    }
    await prisma.user.delete({ where: { id: testUserId } });
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('evaluates arithmetic, safe functions, comparisons, and IF conditionals accurately', () => {
    const cols: any[] = [
      { id: 'c0', headerKey: 'a', originalName: 'a', detectedType: 'Decimal', selectedType: 'Decimal' },
      { id: 'c1', headerKey: 'b', originalName: 'b', detectedType: 'Decimal', selectedType: 'Decimal' },
    ];
    const metrics = [
      { id: 'm1', name: 'mod_val', expression: 'a % b' },
      { id: 'm2', name: 'abs_diff', expression: 'ABS(b - a)' },
      { id: 'm3', name: 'hi', expression: 'MAX(a, b)' },
      { id: 'm4', name: 'lo', expression: 'MIN(a, b)' },
      { id: 'm5', name: 'tier', expression: 'IF(a >= b, "High", "Low")' },
    ];
    const res = resolveAndValidateFormulas(cols, metrics);
    expect(res.valid).toBe(true);

    const out = evaluateFormulasForRow({ a: '10', b: '3' }, 1, cols, res.ordered);
    expect(out.errors.length).toBe(0);
    expect(out.augmentedRow['__calc_mod_val']).toBe('1');
    expect(out.augmentedRow['__calc_abs_diff']).toBe('7');
    expect(out.augmentedRow['__calc_hi']).toBe('10');
    expect(out.augmentedRow['__calc_lo']).toBe('3');
    expect(out.augmentedRow['__calc_tier']).toBe('High');
  });

  it('runs full pipeline: upload -> schema -> formula dependencies -> analytics -> charts -> PDF', async () => {
    const filePath = path.join(tmpDir, 'sales_formulas.csv');
    const csv = [
      'product,price,quantity,cost',
      'Alpha,100,10,60',
      'Beta,50,4,30',
      'Gamma,80,0,40',
      'Delta,120,6,70',
    ].join('\n');
    await fs.writeFile(filePath, csv, 'utf8');

    const { schema } = await inferSchemaFromCsvFile(filePath);
    const formulas = [
      { id: 'f1', name: 'revenue', expression: 'price * quantity' },
      { id: 'f2', name: 'total_cost', expression: 'cost * quantity' },
      { id: 'f3', name: 'profit', expression: 'revenue - total_cost' },
      { id: 'f4', name: 'profit_margin', expression: 'ROUND((profit / revenue) * 100, 2)' },
    ];

    const dataset = await prisma.dataset.create({
      data: {
        userId: testUserId,
        name: 'Sales Formula Dataset',
        currency: 'USD',
        rowCount: 4,
        sourceFileName: 'sales_formulas.csv',
        storagePath: filePath,
        columnsJson: JSON.stringify(schema.columns.map((c) => c.headerKey)),
        schemaJson: JSON.stringify(schema),
        schemaStatus: schema.status,
        formulasJson: JSON.stringify(formulas),
        schemaType: SCHEMA_TYPES.DYNAMIC,
      },
    });
    createdDatasetIds.push(dataset.id);

    const now = new Date();
    const job = await prisma.reportJob.create({
      data: {
        userId: testUserId,
        datasetId: dataset.id,
        reportType: REPORT_TYPES.CSV_REPORT,
        fromDate: now,
        toDate: now,
        status: JOB_STATUS.QUEUED,
        configJson: JSON.stringify({
          title: 'Product Profitability Report',
          formulas,
          includeCharts: true,
          previewRows: 10,
        }),
      },
    });

    await processor({
      data: { jobId: job.id },
      attemptsMade: 0,
      updateProgress: jest.fn(),
    } as any);

    const updated = await prisma.reportJob.findUnique({
      where: { id: job.id },
      include: { artifact: true },
    });
    expect(updated?.status).toBe(JOB_STATUS.COMPLETED);
    expect(updated?.progress).toBe(100);
    expect(updated?.artifact).toBeDefined();
    createdArtifactPaths.push(updated!.artifact!.storagePath);

    const pdfBuf = await fs.readFile(updated!.artifact!.storagePath);
    expect(pdfBuf.slice(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(2000);
  });
});
