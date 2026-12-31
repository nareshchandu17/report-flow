import { prisma, streamDatasetOrders, generateReportAnalyticsStreaming } from 'database';
import { DEFAULT_REPORT_LAYOUT_CONFIG, SCHEMA_TYPES } from 'shared';
import { renderPdfInThread } from '../threads/render-runner';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

describe('Cursor Streaming & Worker Thread PDF Rendering', () => {
  let userId: string;
  let datasetId: string;
  const tmpFiles: string[] = [];

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { name: 'Stream Tester', email: `stream-${Date.now()}@example.com`, password: 'hash' },
    });
    userId = user.id;

    const ds = await prisma.dataset.create({
      data: {
        userId,
        name: '1250 Orders Dataset',
        currency: 'USD',
        rowCount: 1250,
        schemaType: SCHEMA_TYPES.LEGACY,
      },
    });
    datasetId = ds.id;

    const rows = Array.from({ length: 1250 }, (_, i) => ({
      datasetId,
      customerName: `Customer ${i % 10}`,
      amount: (i + 1) * 1.5,
      status: i % 3 === 0 ? 'COMPLETED' : 'PENDING',
      createdAt: new Date(Date.UTC(2026, i % 6, (i % 28) + 1)),
    }));

    for (let i = 0; i < rows.length; i += 250) {
      await prisma.order.createMany({ data: rows.slice(i, i + 250) });
    }
  });

  afterAll(async () => {
    for (const f of tmpFiles) await fs.unlink(f).catch(() => {});
    await prisma.order.deleteMany({ where: { datasetId } });
    await prisma.dataset.deleteMany({ where: { id: datasetId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it('streams 1,250 rows across 500-row cursor batches with zero skips or duplicates and exact SQL parity', async () => {
    const seenIds = new Set<string>();
    let batchCount = 0;
    let streamedSum = 0;

    for await (const batch of streamDatasetOrders(datasetId, 500)) {
      batchCount++;
      for (const row of batch) {
        expect(seenIds.has(row.id)).toBe(false);
        seenIds.add(row.id);
        streamedSum += Number(row.amount);
      }
    }

    expect(batchCount).toBe(3); // 500 + 500 + 250
    expect(seenIds.size).toBe(1250);

    const sqlAgg = await prisma.order.aggregate({
      where: { datasetId },
      _sum: { amount: true },
      _count: { _all: true },
    });
    expect(seenIds.size).toBe(sqlAgg._count._all);
    expect(Math.abs(streamedSum - Number(sqlAgg._sum.amount || 0))).toBeLessThan(0.01);

    const progressMarks: number[] = [];
    const { analytics, rowsProcessed } = await generateReportAnalyticsStreaming(datasetId, userId, {
      batchSize: 500,
      topOrdersLimit: 5,
      onBatchProgress: ({ rowsProcessed: done }) => {
        progressMarks.push(done);
      },
    });

    expect(rowsProcessed).toBe(1250);
    expect(progressMarks).toEqual([500, 1000, 1250]);
    expect(analytics.topOrders.length).toBe(5);
    expect(Math.abs(analytics.kpis.totalRevenue - Number(sqlAgg._sum.amount || 0))).toBeLessThan(0.01);
  });

  it('renders a valid %PDF- directly to disk inside worker_threads and cleans up temp files on error', async () => {
    const { analytics } = await generateReportAnalyticsStreaming(datasetId, userId, { batchSize: 500 });
    const targetPdf = path.join(os.tmpdir(), `thread-pdf-${Date.now()}.pdf`);
    tmpFiles.push(targetPdf);

    const res = await renderPdfInThread({
      mode: 'branded',
      targetPath: targetPdf,
      payload: { analytics, layout: DEFAULT_REPORT_LAYOUT_CONFIG, logoPath: null },
    });

    expect(res.sizeBytes).toBeGreaterThan(2000);
    const buf = await fs.readFile(res.storagePath);
    expect(buf.slice(0, 5).toString('ascii')).toBe('%PDF-');

    // Error path cleans up temp file cleanly
    const failTarget = path.join(os.tmpdir(), `thread-fail-${Date.now()}.pdf`);
    await expect(
      renderPdfInThread({
        mode: 'throw_test',
        targetPath: failTarget,
        payload: { message: 'boom' },
      })
    ).rejects.toThrow('boom');

    const dirFiles = await fs.readdir(os.tmpdir());
    const leftover = dirFiles.filter((f) => f.startsWith(path.basename(failTarget)));
    expect(leftover.length).toBe(0);
  });
});
