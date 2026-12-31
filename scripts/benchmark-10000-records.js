const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');
const { prisma, generateReportAnalyticsStreaming } = require('../packages/database/dist/src/index');
const { DEFAULT_REPORT_LAYOUT_CONFIG, SCHEMA_TYPES } = require('../packages/shared/dist/index');
const { renderPdfInThread } = require('../apps/worker/dist/threads/render-runner');

const TOTAL_ROWS = 10000;
const BATCH_SIZE = 500;

function mb(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

(async () => {
  const baseline = process.memoryUsage();
  let peakHeap = baseline.heapUsed;
  let peakRss = baseline.rss;

  const sampleMem = () => {
    const m = process.memoryUsage();
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
    if (m.rss > peakRss) peakRss = m.rss;
  };

  let user;
  let dataset;
  const pdfPath = path.join(os.tmpdir(), `reportflow-bench-10k-${Date.now()}.pdf`);

  try {
    user = await prisma.user.create({
      data: { name: 'Bench 10k User', email: `bench10k-${Date.now()}@example.com`, password: 'hash' },
    });
    dataset = await prisma.dataset.create({
      data: {
        userId: user.id,
        name: 'Benchmark 10,000 Orders',
        currency: 'USD',
        rowCount: TOTAL_ROWS,
        schemaType: SCHEMA_TYPES.LEGACY,
      },
    });

    console.log(`Seeding ${TOTAL_ROWS.toLocaleString()} real order rows...`);
    const statuses = ['COMPLETED', 'COMPLETED', 'COMPLETED', 'PENDING', 'FAILED'];
    for (let offset = 0; offset < TOTAL_ROWS; offset += BATCH_SIZE) {
      const batch = [];
      for (let i = 0; i < BATCH_SIZE; i++) {
        const idx = offset + i;
        batch.push({
          datasetId: dataset.id,
          customerName: `Account ${(idx % 40) + 1}`,
          amount: Number(((idx % 500) + 12.75).toFixed(2)),
          status: statuses[idx % statuses.length],
          createdAt: new Date(Date.UTC(2026, idx % 12, (idx % 28) + 1)),
        });
      }
      await prisma.order.createMany({ data: batch });
    }

    const sqlAgg = await prisma.order.aggregate({
      where: { datasetId: dataset.id },
      _sum: { amount: true },
      _count: { _all: true },
    });

    const t0 = performance.now();
    sampleMem();

    const { analytics, rowsProcessed } = await generateReportAnalyticsStreaming(dataset.id, user.id, {
      batchSize: BATCH_SIZE,
      topOrdersLimit: 10,
      onBatchProgress: () => sampleMem(),
    });
    const tStreamEnd = performance.now();

    const renderRes = await renderPdfInThread({
      mode: 'branded',
      targetPath: pdfPath,
      payload: { analytics, layout: DEFAULT_REPORT_LAYOUT_CONFIG, logoPath: null },
    });
    sampleMem();
    const tTotalEnd = performance.now();

    const pdfBuf = fs.readFileSync(renderRes.storagePath);
    const isPdf = pdfBuf.slice(0, 5).toString('ascii') === '%PDF-';

    const exactCount = rowsProcessed === TOTAL_ROWS && rowsProcessed === sqlAgg._count._all;
    const revDiff = Math.abs(analytics.kpis.totalRevenue - Number(sqlAgg._sum.amount || 0));
    const exactRevenue = revDiff < 0.01;
    const totalMs = Math.round(tTotalEnd - t0);
    const rowsPerSec = Math.round((rowsProcessed / (tTotalEnd - t0)) * 1000);

    console.log(
      JSON.stringify(
        {
          rowsProcessed,
          sqlCount: sqlAgg._count._all,
          exactCount,
          streamedRevenue: Number(analytics.kpis.totalRevenue.toFixed(2)),
          sqlRevenue: Number(Number(sqlAgg._sum.amount || 0).toFixed(2)),
          exactRevenue,
          streamMs: Math.round(tStreamEnd - t0),
          pdfRenderMs: Math.round(tTotalEnd - tStreamEnd),
          totalMs,
          rowsPerSec,
          pdfBytes: renderRes.sizeBytes,
          isPdf,
          baselineHeapMB: mb(baseline.heapUsed),
          peakHeapMB: mb(peakHeap),
          peakRssMB: mb(peakRss),
        },
        null,
        2
      )
    );

    if (!exactCount) throw new Error('Row count mismatch!');
    if (!exactRevenue) throw new Error(`Revenue mismatch: diff=${revDiff}`);
    if (!isPdf || renderRes.sizeBytes <= 0) throw new Error('Invalid PDF output!');

    console.log('BENCHMARK_10K_PASS');
  } finally {
    if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
    if (dataset) {
      await prisma.order.deleteMany({ where: { datasetId: dataset.id } }).catch(() => {});
      await prisma.dataset.deleteMany({ where: { id: dataset.id } }).catch(() => {});
    }
    if (user) {
      await prisma.user.deleteMany({ where: { id: user.id } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
})().catch((err) => {
  console.error('BENCHMARK_10K_FAIL:', err);
  process.exit(1);
});
