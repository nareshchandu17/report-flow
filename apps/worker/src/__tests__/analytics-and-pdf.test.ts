import { prisma } from 'database';
import {
  DatasetAnalyticsAccumulator,
  JOB_STATUS,
  REPORT_TYPES,
  SCHEMA_TYPES,
  buildChartSpecs,
  inferSchemaFromCsvFile,
  parseCsvFile,
} from 'shared';
import processor from '../processor';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

describe('Phase 3: Dynamic Analytics, Chart Selection & Adaptive PDF', () => {
  let testUserId: string;
  let tmpDir: string;
  const createdDatasetIds: string[] = [];
  const createdArtifactPaths: string[] = [];

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-phase3-'));
    const user = await prisma.user.create({
      data: {
        name: 'Phase 3 Test User',
        email: `phase3-${Date.now()}@example.com`,
        password: 'hash',
      },
    });
    testUserId = user.id;
  });

  afterAll(async () => {
    for (const p of createdArtifactPaths) {
      await fs.unlink(p).catch(() => {});
    }
    if (createdDatasetIds.length > 0) {
      const jobs = await prisma.reportJob.findMany({
        where: { datasetId: { in: createdDatasetIds } },
      });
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

  async function analyzeCsv(name: string, csv: string) {
    const filePath = path.join(tmpDir, `${name}.csv`);
    await fs.writeFile(filePath, csv, 'utf8');
    const { schema } = await inferSchemaFromCsvFile(filePath);
    const acc = new DatasetAnalyticsAccumulator(schema);
    await parseCsvFile(filePath, {
      onRow: (row, _rn, isValid) => acc.addRow(row, isValid),
    });
    const analytics = acc.buildAnalytics();
    const charts = buildChartSpecs(analytics);
    return { filePath, schema, analytics, charts };
  }

  async function runEndToEnd(name: string, filePath: string, schema: any, config?: any) {
    const dataset = await prisma.dataset.create({
      data: {
        userId: testUserId,
        name,
        currency: 'USD',
        rowCount: 0,
        sourceFileName: path.basename(filePath),
        storagePath: filePath,
        columnsJson: JSON.stringify(schema.columns.map((c: any) => c.headerKey)),
        schemaJson: JSON.stringify(schema),
        schemaStatus: schema.status,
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
        configJson: config ? JSON.stringify(config) : undefined,
      },
    });

    const progressUpdates: number[] = [];
    await processor({
      data: { jobId: job.id },
      attemptsMade: 0,
      updateProgress: jest.fn((p: number) => progressUpdates.push(p)),
    } as any);

    const updated = await prisma.reportJob.findUnique({
      where: { id: job.id },
      include: { artifact: true },
    });
    expect(updated?.status).toBe(JOB_STATUS.COMPLETED);
    expect(updated?.progress).toBe(100);
    expect(updated?.artifact).toBeDefined();
    createdArtifactPaths.push(updated!.artifact!.storagePath);

    const buf = await fs.readFile(updated!.artifact!.storagePath);
    expect(buf.slice(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1500);
    return { buf, progressUpdates };
  }

  it('Employee dataset: computes salary stats, department distribution, joining-date range, and charts', async () => {
    const csv = [
      'Employee ID,Name,Department,Salary,Joining Date,Active',
      '001,Alice,Engineering,120000,2022-01-10,true',
      '002,Bob,Engineering,140000,2022-06-15,true',
      '003,Carol,Sales,90000,2023-03-01,false',
      '004,Dan,Sales,100000,2024-01-20,true',
      '005,Eve,Finance,110000,2024-09-05,true',
    ].join('\n');

    const { filePath, schema, analytics, charts } = await analyzeCsv('employees_p3', csv);
    const salary = analytics.numeric.find((n) => n.columnName === 'Salary')!;
    expect(salary.min).toBe(90000);
    expect(salary.max).toBe(140000);
    expect(salary.sum).toBe(560000);
    expect(salary.mean).toBe(112000);
    expect(salary.median).toBe(110000);
    expect(salary.stdDev).toBeGreaterThan(0);

    const dept = analytics.categorical.find((c) => c.columnName === 'Department')!;
    expect(dept.uniqueCount).toBe(3);
    expect(dept.topValues[0].count).toBe(2);

    const joined = analytics.dates.find((d) => d.columnName === 'Joining Date')!;
    expect(joined.earliest).toBe('2022-01-10');
    expect(joined.latest).toBe('2024-09-05');
    expect(joined.rangeDays).toBeGreaterThan(900);

    expect(charts.some((c) => c.type === 'histogram')).toBe(true);
    expect(charts.some((c) => c.type === 'bar')).toBe(true);
    expect(charts.some((c) => c.type === 'line')).toBe(true);

    const { progressUpdates } = await runEndToEnd('Employees Phase 3', filePath, schema, {
      title: 'Custom Employee Analytics',
      previewRows: 10,
      includeCharts: true,
    });
    expect(progressUpdates).toContain(50);
    expect(progressUpdates).toContain(65);
    expect(progressUpdates).toContain(100);
  });

  it('E-commerce dataset: computes price/quantity stats, scatter candidate, category & stock distributions', async () => {
    const csv = [
      'Product,Price,Quantity,Category,In Stock',
      'Widget A,20.5,10,Electronics,yes',
      'Widget B,45.0,5,Electronics,yes',
      'Chair C,120.0,2,Furniture,no',
      'Lamp D,35.5,8,Furniture,yes',
      'Mouse E,15.0,20,Electronics,yes',
    ].join('\n');

    const { filePath, schema, analytics, charts } = await analyzeCsv('ecommerce_p3', csv);
    expect(analytics.numeric.length).toBe(2);
    expect(analytics.scatterCandidate).not.toBeNull();
    expect(charts.some((c) => c.type === 'scatter')).toBe(true);
    expect(charts.some((c) => c.type === 'bar')).toBe(true);

    await runEndToEnd('E-commerce Phase 3', filePath, schema);
  });

  it('Transaction dataset: tracks amount stats, payment method distribution, date trends, and duplicates', async () => {
    const csv = [
      'Transaction ID,Amount,Date,Payment Method,Status',
      'T1,100.00,2026-10-01,CARD,SETTLED',
      'T2,250.50,2026-10-02,WIRE,PENDING',
      'T3,50.00,2026-10-02,CARD,SETTLED',
      'T1,100.00,2026-10-01,CARD,SETTLED',
    ].join('\n');

    const { filePath, schema, analytics } = await analyzeCsv('transactions_p3', csv);
    expect(analytics.dataset.totalRecords).toBe(4);
    expect(analytics.dataset.duplicateRecords).toBe(1);
    expect(analytics.numeric.find((n) => n.columnName === 'Amount')?.sum).toBe(500.5);

    await runEndToEnd('Transactions Phase 3', filePath, schema);
  });

  it('handles numeric-only, string-only, date-only, empty, and high-cardinality datasets without irrelevant charts', async () => {
    const numOnly = await analyzeCsv('num_only', 'a,b\n1,10\n2,20\n3,30\n4,40');
    expect(numOnly.analytics.categorical.length).toBe(0);
    expect(numOnly.analytics.dates.length).toBe(0);

    const strOnly = await analyzeCsv(
      'str_only',
      ['uid,note', ...Array.from({ length: 12 }, (_, i) => `USER_${i},val_${i}`)].join('\n')
    );
    expect(strOnly.analytics.numeric.length).toBe(0);
    expect(strOnly.analytics.categorical[0].isHighCardinality).toBe(true);
    expect(strOnly.charts.some((c) => c.type === 'bar')).toBe(false);

    const dateOnly = await analyzeCsv('date_only', 'd\n2026-01-01\n2026-02-01\n2026-03-01');
    expect(dateOnly.analytics.dates.length).toBe(1);
    expect(dateOnly.charts.some((c) => c.type === 'line')).toBe(true);

    const emptyCol = await analyzeCsv('empty_col', 'name,blank\nAlice,\nBob,');
    expect(emptyCol.analytics.dataset.completenessPercent).toBe(50);

    await runEndToEnd('String Only Custom Config', strOnly.filePath, strOnly.schema, {
      title: 'Minimal String Report',
      includeCharts: false,
      sections: {
        executiveOverview: true,
        schemaOverview: true,
        statisticalSummary: true,
        visualAnalytics: false,
        dataPreview: true,
        processingSummary: true,
      },
    });
  });

  it('handles large 5,000-row dataset incrementally', async () => {
    const lines = ['group,metric,score,day'];
    for (let i = 0; i < 5000; i++) {
      lines.push(`G${i % 4},${i * 2},${(i % 100) + 0.5},2026-0${(i % 6) + 1}-15`);
    }
    const { filePath, schema, analytics } = await analyzeCsv('large_5000_p3', lines.join('\n'));
    expect(analytics.dataset.totalRecords).toBe(5000);
    expect(analytics.numeric.find((n) => n.columnName === 'metric')?.count).toBe(5000);
    expect(analytics.categorical.find((c) => c.columnName === 'group')?.uniqueCount).toBe(4);

    await runEndToEnd('Large 5k Report', filePath, schema, { previewRows: 20 });
  });
});
