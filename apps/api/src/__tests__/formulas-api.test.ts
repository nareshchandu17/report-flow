import request from 'supertest';
import express from 'express';
import datasetRoutes from '../routes/datasets';
import { prisma } from 'database';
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
  optionalAuthMiddleware: (_req: any, _res: any, next: any) => next(),
}));

describe('Phase 4: Formula Metrics CRUD, Validation, Security & Preview API', () => {
  let app: express.Application;
  let ownerUserId: string;
  let otherUserId: string;
  let datasetId: string;
  const filesToCleanup: string[] = [];

  beforeAll(async () => {
    const owner = await prisma.user.create({
      data: { name: 'Formula Owner', email: `f-owner-${Date.now()}@example.com`, password: 'hash' },
    });
    const other = await prisma.user.create({
      data: { name: 'Formula Other', email: `f-other-${Date.now()}@example.com`, password: 'hash' },
    });
    ownerUserId = owner.id;
    otherUserId = other.id;

    app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.log = { error: jest.fn(), info: jest.fn() };
      next();
    });
    app.use('/api/datasets', datasetRoutes);

    const csv = Buffer.from(
      [
        'product,unit price,quantity,cost,dup,dup',
        'Widget A,100,5,60,10,20',
        'Widget B,50,0,30,5,15',
        'Widget C,80,,40,2,4',
      ].join('\n')
    );

    const uploadRes = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .attach('file', csv, 'products_formulas.csv')
      .expect(200);

    datasetId = uploadRes.body.dataset.id;
    filesToCleanup.push(uploadRes.body.dataset.storagePath);
  });

  afterAll(async () => {
    for (const p of filesToCleanup) await fs.unlink(p).catch(() => {});
    await prisma.dataset.deleteMany({ where: { userId: { in: [ownerUserId, otherUserId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, otherUserId] } } });
  });

  it('creates dependent formulas with bracketed refs, spaces, duplicate headers, and previews real rows', async () => {
    // revenue = [unit price] * [quantity]
    const revRes = await request(app)
      .post(`/api/datasets/${datasetId}/formulas`)
      .set('x-test-user-id', ownerUserId)
      .send({ name: 'revenue', expression: '[unit price] * [quantity]' })
      .expect(201);
    const revId = revRes.body.formula.id;

    // total_cost = [cost] * [quantity]
    await request(app)
      .post(`/api/datasets/${datasetId}/formulas`)
      .set('x-test-user-id', ownerUserId)
      .send({ name: 'total_cost', expression: '[cost] * [quantity]' })
      .expect(201);

    // profit = revenue - total_cost (depends on previous metrics!)
    await request(app)
      .post(`/api/datasets/${datasetId}/formulas`)
      .set('x-test-user-id', ownerUserId)
      .send({ name: 'profit', expression: 'revenue - total_cost' })
      .expect(201);

    // profit_margin = ROUND((profit / revenue) * 100, 2) (will divide by zero on row 2!)
    await request(app)
      .post(`/api/datasets/${datasetId}/formulas`)
      .set('x-test-user-id', ownerUserId)
      .send({ name: 'profit_margin', expression: 'ROUND((profit / revenue) * 100, 2)' })
      .expect(201);

    // Reference disambiguated duplicate header [dup_2]
    await request(app)
      .post(`/api/datasets/${datasetId}/formulas`)
      .set('x-test-user-id', ownerUserId)
      .send({ name: 'dup_sum', expression: 'SUM([dup], [dup_2])' })
      .expect(201);

    // Preview against real CSV rows
    const previewRes = await request(app)
      .post(`/api/datasets/${datasetId}/formulas/preview`)
      .set('x-test-user-id', ownerUserId)
      .send({ sampleLimit: 5 })
      .expect(200);

    expect(previewRes.body.valid).toBe(true);
    expect(previewRes.body.sampleRows[0]['__calc_revenue']).toBe('500');
    expect(previewRes.body.sampleRows[0]['__calc_total_cost']).toBe('300');
    expect(previewRes.body.sampleRows[0]['__calc_profit']).toBe('200');
    expect(previewRes.body.sampleRows[0]['__calc_profit_margin']).toBe('40');
    expect(previewRes.body.sampleRows[0]['__calc_dup_sum']).toBe('30');
    // Row 2 has quantity=0 => revenue=0 => profit_margin hits division by zero (null + recorded error)
    expect(previewRes.body.sampleRows[1]['__calc_profit_margin']).toBe('');
    expect(previewRes.body.errors.some((e: any) => e.reason.includes('Division by zero'))).toBe(true);
    // Row 3 has missing quantity => null propagation
    expect(previewRes.body.sampleRows[2]['__calc_revenue']).toBe('');

    // Prevent deleting revenue while profit depends on it
    await request(app)
      .delete(`/api/datasets/${datasetId}/formulas/${revId}`)
      .set('x-test-user-id', ownerUserId)
      .expect(400);
  });

  it('blocks security violations, unknown columns, circular refs, invalid functions, and unauthorized access', async () => {
    // Unauthorized user -> 403
    await request(app)
      .get(`/api/datasets/${datasetId}/formulas`)
      .set('x-test-user-id', otherUserId)
      .expect(403);

    // Disallowed function / JS execution attempts
    for (const badExpr of [
      'eval("1+1")',
      'process.env.SECRET',
      'require("fs")',
      'UNKNOWN_FN(10)',
      'nonexistent_col + 1',
      '((1 + 2)',
      '10 + ' + '1+'.repeat(120) + '1',
    ]) {
      const res = await request(app)
        .post(`/api/datasets/${datasetId}/formulas/validate`)
        .set('x-test-user-id', ownerUserId)
        .send({ name: 'bad_metric', expression: badExpr })
        .expect(400);
      expect(res.body.valid).toBe(false);
    }

    // Circular dependency detection (a -> b -> a)
    const circRes = await request(app)
      .post(`/api/datasets/${datasetId}/formulas/validate`)
      .set('x-test-user-id', ownerUserId)
      .send({
        formulas: [
          { id: 'c1', name: 'metric_a', expression: 'metric_b + 1' },
          { id: 'c2', name: 'metric_b', expression: 'metric_a * 2' },
        ],
      })
      .expect(400);
    expect(circRes.body.issues.some((i: any) => i.code === 'CIRCULAR_DEPENDENCY')).toBe(true);
  });
});
