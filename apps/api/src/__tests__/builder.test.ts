import request from 'supertest';
import express from 'express';
import templateRoutes from '../routes/templates';
import brandingRoutes from '../routes/branding';
import reportRoutes from '../routes/reports';
import { prisma } from 'database';
import { DEFAULT_REPORT_LAYOUT_CONFIG, REPORT_TYPES, SCHEMA_TYPES } from 'shared';
import fs from 'fs/promises';

jest.mock('../queue', () => ({
  reportQueue: {
    add: jest.fn().mockResolvedValue({ id: 'mock-bull-job-id' }),
  },
}));

jest.mock('../middleware/auth', () => ({
  authMiddleware: (req: any, res: any, next: any) => {
    const uid = req.headers['x-test-user-id'];
    if (!uid) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing auth' } });
    req.currentUser = { id: String(uid) };
    next();
  },
}));

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082',
  'hex'
);

describe('Custom Report Builder API (Templates, Logo Upload, Snapshots)', () => {
  let app: express.Application;
  let ownerId: string;
  let otherId: string;
  let datasetId: string;
  const createdLogoIds: string[] = [];

  beforeAll(async () => {
    const owner = await prisma.user.create({
      data: { name: 'Builder Owner', email: `bld-owner-${Date.now()}@example.com`, password: 'hash' },
    });
    const other = await prisma.user.create({
      data: { name: 'Builder Other', email: `bld-other-${Date.now()}@example.com`, password: 'hash' },
    });
    ownerId = owner.id;
    otherId = other.id;

    const ds = await prisma.dataset.create({
      data: {
        userId: ownerId,
        name: 'Builder Orders',
        currency: 'USD',
        rowCount: 2,
        schemaType: SCHEMA_TYPES.LEGACY,
      },
    });
    datasetId = ds.id;

    await prisma.order.createMany({
      data: [
        { datasetId, customerName: 'Acme Corp', amount: 500, status: 'COMPLETED', createdAt: new Date('2026-06-01') },
        { datasetId, customerName: 'Beta LLC', amount: 250, status: 'PENDING', createdAt: new Date('2026-06-02') },
      ],
    });

    app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.log = { error: jest.fn(), info: jest.fn() };
      next();
    });
    app.use('/api/templates', templateRoutes);
    app.use('/api/branding', brandingRoutes);
    app.use('/api/reports', reportRoutes);
  });

  afterAll(async () => {
    for (const id of createdLogoIds) {
      const asset = await prisma.brandAsset.findUnique({ where: { id } });
      if (asset?.storagePath) await fs.unlink(asset.storagePath).catch(() => {});
    }
    await prisma.reportJob.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    await prisma.reportTemplate.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    await prisma.brandAsset.deleteMany({ where: { userId: { in: [ownerId, otherId] } } });
    await prisma.order.deleteMany({ where: { datasetId } });
    await prisma.dataset.deleteMany({ where: { id: datasetId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } });
  });

  it('supports template CRUD with strict cross-user 403 isolation', async () => {
    const createRes = await request(app)
      .post('/api/templates')
      .set('x-test-user-id', ownerId)
      .send({
        name: 'Board Deck Layout',
        description: 'Executive summary template',
        layoutConfig: DEFAULT_REPORT_LAYOUT_CONFIG,
      })
      .expect(201);

    const templateId = createRes.body.id;

    // Cross-user access -> 403
    await request(app).get(`/api/templates/${templateId}`).set('x-test-user-id', otherId).expect(403);
    await request(app)
      .patch(`/api/templates/${templateId}`)
      .set('x-test-user-id', otherId)
      .send({ name: 'Hijacked' })
      .expect(403);
    await request(app).delete(`/api/templates/${templateId}`).set('x-test-user-id', otherId).expect(403);

    // Owner read + update + preview + report snapshot
    await request(app).get(`/api/templates/${templateId}`).set('x-test-user-id', ownerId).expect(200);
    const patchRes = await request(app)
      .patch(`/api/templates/${templateId}`)
      .set('x-test-user-id', ownerId)
      .send({ name: 'Q2 Board Deck' })
      .expect(200);
    expect(patchRes.body.name).toBe('Q2 Board Deck');

    // Multi-chart preview endpoint returns real ReportAnalyticsData + layoutConfig
    const previewRes = await request(app)
      .get(`/api/reports/preview?datasetId=${datasetId}&templateId=${templateId}`)
      .set('x-test-user-id', ownerId)
      .expect(200);
    expect(previewRes.body.kpis.totalRevenue).toBe(750);
    expect(previewRes.body.kpis.totalOrders).toBe(2);
    expect(previewRes.body.ordersByStatus.length).toBe(2);
    expect(previewRes.body.layoutConfig.theme.preset).toBe('executive_slate');

    // POST /api/reports captures immutable layoutSnapshot
    const jobRes = await request(app)
      .post('/api/reports')
      .set('x-test-user-id', ownerId)
      .send({
        reportType: REPORT_TYPES.SALES_SUMMARY,
        datasetId,
        templateId,
        fromDate: '2026-01-01T00:00:00.000Z',
        toDate: '2026-12-31T00:00:00.000Z',
      })
      .expect(202);

    const dbJob = await prisma.reportJob.findUnique({ where: { id: jobRes.body.jobId } });
    expect(dbJob?.templateId).toBe(templateId);
    expect(dbJob?.layoutSnapshot).toBeTruthy();
    const snapshot = JSON.parse(dbJob!.layoutSnapshot!);
    expect(snapshot.widgets.length).toBe(DEFAULT_REPORT_LAYOUT_CONFIG.widgets.length);

    // Owner delete
    await request(app).delete(`/api/templates/${templateId}`).set('x-test-user-id', ownerId).expect(200);
  });

  it('validates logo upload magic bytes & 2 MB cap and isolates logos per user', async () => {
    // Reject fake PNG (invalid magic bytes)
    await request(app)
      .post('/api/branding/logo')
      .set('x-test-user-id', ownerId)
      .attach('file', Buffer.from('not-a-real-png'), { filename: 'fake.png', contentType: 'image/png' })
      .expect(400);

    // Reject oversized logo (>2 MB)
    const bigBuf = Buffer.concat([VALID_PNG, Buffer.alloc(2 * 1024 * 1024 + 10)]);
    await request(app)
      .post('/api/branding/logo')
      .set('x-test-user-id', ownerId)
      .attach('file', bigBuf, { filename: 'big.png', contentType: 'image/png' })
      .expect(400);

    // Accept valid PNG (201)
    const uploadRes = await request(app)
      .post('/api/branding/logo')
      .set('x-test-user-id', ownerId)
      .attach('file', VALID_PNG, { filename: 'brand.png', contentType: 'image/png' })
      .expect(201);

    const logoId = uploadRes.body.id;
    createdLogoIds.push(logoId);

    // Cross-user GET / DELETE -> 403
    await request(app).get(`/api/branding/logo/${logoId}`).set('x-test-user-id', otherId).expect(403);
    await request(app).delete(`/api/branding/logo/${logoId}`).set('x-test-user-id', otherId).expect(403);

    // Owner GET -> 200 image/png
    const getRes = await request(app).get(`/api/branding/logo/${logoId}`).set('x-test-user-id', ownerId).expect(200);
    expect(getRes.headers['content-type']).toBe('image/png');

    // Owner DELETE -> 200
    await request(app).delete(`/api/branding/logo/${logoId}`).set('x-test-user-id', ownerId).expect(200);
  });
});
