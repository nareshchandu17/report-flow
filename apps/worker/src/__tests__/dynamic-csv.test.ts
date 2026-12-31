import { prisma } from 'database';
import { JOB_STATUS, REPORT_TYPES, SCHEMA_TYPES, parseCsvFile, CsvValidationError } from 'shared';
import processor from '../processor';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

describe('Worker Dynamic CSV Processing', () => {
  let testUserId: string;
  let tmpDir: string;
  const createdDatasetIds: string[] = [];
  const createdArtifactPaths: string[] = [];

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'reportflow-dynamic-'));
    const user = await prisma.user.create({
      data: {
        name: 'Dynamic CSV Test User',
        email: `dynamic-worker-${Date.now()}@example.com`,
        password: 'hashedpassword',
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

  async function runDynamicCsvJob(name: string, fileName: string, content: string) {
    const filePath = path.join(tmpDir, fileName);
    await fs.writeFile(filePath, content, 'utf8');

    const summary = await parseCsvFile(filePath);
    const dataset = await prisma.dataset.create({
      data: {
        userId: testUserId,
        name,
        currency: 'USD',
        rowCount: summary.totalRows,
        invalidRowCount: summary.invalidRows,
        sourceFileName: fileName,
        storagePath: filePath,
        fileSize: Buffer.byteLength(content, 'utf8'),
        columnsJson: JSON.stringify(summary.headers),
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
      },
    });

    const mockBullJob: any = {
      data: { jobId: job.id },
      attemptsMade: 0,
      updateProgress: jest.fn(),
    };

    await processor(mockBullJob);

    const updatedJob = await prisma.reportJob.findUnique({
      where: { id: job.id },
      include: { artifact: true, dataset: true },
    });

    expect(updatedJob?.status).toBe(JOB_STATUS.COMPLETED);
    expect(updatedJob?.progress).toBe(100);
    expect(updatedJob?.artifact).toBeDefined();

    const artifact = updatedJob!.artifact!;
    createdArtifactPaths.push(artifact.storagePath);

    const stats = await fs.stat(artifact.storagePath);
    expect(stats.size).toBeGreaterThan(500);
    expect(artifact.mimeType).toBe('application/pdf');

    // Verify valid PDF header bytes
    const fh = await fs.open(artifact.storagePath, 'r');
    const headerBuf = Buffer.alloc(5);
    await fh.read(headerBuf, 0, 5, 0);
    await fh.close();
    expect(headerBuf.toString('ascii')).toBe('%PDF-');

    return { updatedJob: updatedJob!, artifact };
  }

  it('Dataset A: Employees (name, department, salary)', async () => {
    const csv = `name,department,salary\nAlice Johnson,Engineering,125000\nBob Smith,Finance,98000\nCarol Lee,Operations,87500`;
    const result = await runDynamicCsvJob('Employees', 'employees.csv', csv);
    expect(result.updatedJob.dataset.rowCount).toBe(3);
    expect(result.updatedJob.dataset.invalidRowCount).toBe(0);
  });

  it('Dataset B: E-commerce (product, price, quantity, category, stock)', async () => {
    const csv = `\uFEFFproduct,price,quantity,category,stock\n"Wireless Mouse, Ergonomic",29.99,150,Accessories,420\n"Mechanical Keyboard",89.50,45,Accessories,\n"USB-C Hub",39.00,,Electronics,85`;
    const result = await runDynamicCsvJob('E-commerce Catalog', 'ecommerce.csv', csv);
    expect(result.updatedJob.dataset.rowCount).toBe(3);
  });

  it('Dataset C: Transactions (transaction_id, date, amount, payment_method, status)', async () => {
    const csv = `transaction_id,date,amount,payment_method,status\nTXN-1001,2026-12-01,150.00,CARD,SETTLED\nTXN-1002,2026-12-02,75.25,WIRE,PENDING\nTXN-1003,2026-12-03,12.00,CASH`;
    const result = await runDynamicCsvJob('Transactions', 'transactions.csv', csv);
    expect(result.updatedJob.dataset.rowCount).toBe(3);
    expect(result.updatedJob.dataset.invalidRowCount).toBe(1);
  });

  it('Duplicate headers & wide dataset (15 columns, landscape + column grouping)', async () => {
    const headers = Array.from({ length: 14 }, (_, i) => `col_${i + 1}`);
    headers.push('col_1'); // intentional duplicate
    const rows = Array.from({ length: 8 }, (_, r) =>
      headers.map((h, c) => (c === 2 ? `"Value ${r}, with comma & long descriptive text"` : `r${r}_c${c}`)).join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const result = await runDynamicCsvJob('Wide Dataset', 'wide_15_cols.csv', csv);
    expect(result.updatedJob.dataset.rowCount).toBe(8);
  });

  it('Header-only CSV (0 data rows)', async () => {
    const csv = `col_a,col_b,col_c\n`;
    const result = await runDynamicCsvJob('Header Only', 'header_only.csv', csv);
    expect(result.updatedJob.dataset.rowCount).toBe(0);
  });

  it('Rejects empty and malformed CSVs via parser', async () => {
    const emptyPath = path.join(tmpDir, 'empty.csv');
    await fs.writeFile(emptyPath, '', 'utf8');
    await expect(parseCsvFile(emptyPath)).rejects.toThrow(CsvValidationError);

    const badPath = path.join(tmpDir, 'malformed.csv');
    await fs.writeFile(badPath, 'a,b\n1,"unclosed', 'utf8');
    await expect(parseCsvFile(badPath)).rejects.toThrow(CsvValidationError);
  });
});
