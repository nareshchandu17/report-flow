import { prisma } from 'database';
import {
  JOB_STATUS,
  REPORT_TYPES,
  SCHEMA_TYPES,
  applyAndValidateSchemaOverrides,
  inferSchemaFromCsvFile,
} from 'shared';
import processor from '../processor';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

describe('Phase 2: Worker Schema Override & PDF Integration', () => {
  let testUserId: string;
  let tmpDir: string;
  const createdDatasetIds: string[] = [];
  const createdArtifactPaths: string[] = [];

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-phase2-worker-'));
    const user = await prisma.user.create({
      data: {
        name: 'Phase 2 Worker Test',
        email: `phase2-worker-${Date.now()}@example.com`,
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

  it('persists overridden schema through worker validation and generates PDF with schema overview', async () => {
    const filePath = path.join(tmpDir, 'employee_override.csv');
    const csv = [
      'Employee ID,Salary,Joining Date,Active',
      '1001,120000,2024-01-15,true',
      '1002,not-a-number,2024-02-20,false',
      '1003,95000,2024-03-01,true',
    ].join('\n');
    await fs.writeFile(filePath, csv, 'utf8');

    const { parseSummary, schema } = await inferSchemaFromCsvFile(filePath);
    const idCol = schema.columns.find((c) => c.originalName === 'Employee ID')!;
    const salaryCol = schema.columns.find((c) => c.originalName === 'Salary')!;

    // Override Employee ID -> String, force Salary -> Integer (will flag row 2 as type failure)
    const overrideRes = applyAndValidateSchemaOverrides(schema, {
      [idCol.id]: 'String',
      [salaryCol.id]: 'Integer',
    });
    expect(overrideRes.valid).toBe(true);
    expect(overrideRes.warnings.length).toBe(1);

    const dataset = await prisma.dataset.create({
      data: {
        userId: testUserId,
        name: 'Employees Override Test',
        currency: 'USD',
        rowCount: parseSummary.totalRows,
        invalidRowCount: parseSummary.invalidRows,
        sourceFileName: 'employee_override.csv',
        storagePath: filePath,
        fileSize: Buffer.byteLength(csv, 'utf8'),
        columnsJson: JSON.stringify(parseSummary.headers),
        schemaJson: JSON.stringify(overrideRes.updatedSchema),
        schemaStatus: overrideRes.updatedSchema.status,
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

    await processor({
      data: { jobId: job.id },
      attemptsMade: 0,
      updateProgress: jest.fn(),
    } as any);

    const updatedJob = await prisma.reportJob.findUnique({
      where: { id: job.id },
      include: { artifact: true, dataset: true },
    });

    expect(updatedJob?.status).toBe(JOB_STATUS.COMPLETED);
    expect(updatedJob?.artifact).toBeDefined();
    createdArtifactPaths.push(updatedJob!.artifact!.storagePath);

    // Verify stored schema kept user override AND tracked the 1 type validation failure on Salary
    const persistedSchema = JSON.parse(updatedJob!.dataset.schemaJson!);
    expect(persistedSchema.status).toBe('OVERRIDDEN');
    expect(persistedSchema.columns.find((c: any) => c.originalName === 'Employee ID').selectedType).toBe('String');
    expect(persistedSchema.columns.find((c: any) => c.originalName === 'Salary').selectedType).toBe('Integer');
    expect(persistedSchema.columns.find((c: any) => c.originalName === 'Salary').typeIssueCount).toBe(1);

    // Verify PDF exists and is valid
    const pdfBuf = await fs.readFile(updatedJob!.artifact!.storagePath);
    expect(pdfBuf.slice(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(1000);
  });
});
