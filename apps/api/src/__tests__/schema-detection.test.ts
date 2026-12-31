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
    if (!uid) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing auth' } });
    }
    req.currentUser = { id: String(uid) };
    next();
  },
  optionalAuthMiddleware: (_req: any, _res: any, next: any) => next(),
}));

describe('Phase 2: Automatic Schema Detection & Override API', () => {
  let app: express.Application;
  let ownerUserId: string;
  let otherUserId: string;
  const filesToCleanup: string[] = [];

  beforeAll(async () => {
    const owner = await prisma.user.create({
      data: { name: 'Owner', email: `schema-owner-${Date.now()}@example.com`, password: 'hash' },
    });
    const other = await prisma.user.create({
      data: { name: 'Other', email: `schema-other-${Date.now()}@example.com`, password: 'hash' },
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
  });

  afterAll(async () => {
    for (const filePath of filesToCleanup) {
      await fs.unlink(filePath).catch(() => {});
    }
    await prisma.reportJob.deleteMany({ where: { userId: { in: [ownerUserId, otherUserId] } } });
    await prisma.dataset.deleteMany({ where: { userId: { in: [ownerUserId, otherUserId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, otherUserId] } } });
  });

  it('infers Employee dataset types accurately (preserving leading-zero Employee ID as String)', async () => {
    const csv = Buffer.from(
      [
        'Employee ID,Name,Salary,Joining Date,Active',
        '00101,Alice Johnson,125000,2024-01-15,true',
        '00102,Bob Smith,98000,2023-06-01,false',
        '00103,Carol Lee,87500,2025-03-10,true',
      ].join('\n')
    );

    const res = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .field('name', 'Employees')
      .attach('file', csv, 'employees.csv')
      .expect(200);

    filesToCleanup.push(res.body.dataset.storagePath);
    const cols = res.body.schema.columns;
    expect(cols.find((c: any) => c.originalName === 'Employee ID').detectedType).toBe('String');
    expect(cols.find((c: any) => c.originalName === 'Name').detectedType).toBe('String');
    expect(cols.find((c: any) => c.originalName === 'Salary').detectedType).toBe('Integer');
    expect(cols.find((c: any) => c.originalName === 'Joining Date').detectedType).toBe('Date');
    expect(cols.find((c: any) => c.originalName === 'Active').detectedType).toBe('Boolean');
  });

  it('infers E-commerce dataset types accurately including Decimal and missing values', async () => {
    const csv = Buffer.from(
      [
        'Product,Price,Quantity,Category,In Stock',
        'Widget Pro,49.99,10,Electronics,yes',
        'Cable USB-C,12,25,Accessories,no',
        'Laptop Stand,,5,Office,yes',
      ].join('\n')
    );

    const res = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .attach('file', csv, 'ecommerce.csv')
      .expect(200);

    filesToCleanup.push(res.body.dataset.storagePath);
    const cols = res.body.schema.columns;
    expect(cols.find((c: any) => c.originalName === 'Product').detectedType).toBe('String');
    expect(cols.find((c: any) => c.originalName === 'Price').detectedType).toBe('Decimal');
    expect(cols.find((c: any) => c.originalName === 'Price').missingCount).toBe(1);
    expect(cols.find((c: any) => c.originalName === 'Quantity').detectedType).toBe('Integer');
    expect(cols.find((c: any) => c.originalName === 'In Stock').detectedType).toBe('Boolean');
  });

  it('infers Transaction dataset types and preserves long numeric IDs as String', async () => {
    const csv = Buffer.from(
      [
        'Transaction ID,Amount,Date,Payment Method,Status',
        '998877665544332211,150.25,2026-12-01T14:30:00Z,CARD,SETTLED',
        '998877665544332212,75.00,2026-12-02T09:15:30Z,WIRE,PENDING',
      ].join('\n')
    );

    const res = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .attach('file', csv, 'transactions.csv')
      .expect(200);

    filesToCleanup.push(res.body.dataset.storagePath);
    const cols = res.body.schema.columns;
    expect(cols.find((c: any) => c.originalName === 'Transaction ID').detectedType).toBe('String');
    expect(cols.find((c: any) => c.originalName === 'Amount').detectedType).toBe('Decimal');
    expect(cols.find((c: any) => c.originalName === 'Date').detectedType).toBe('DateTime');
    expect(cols.find((c: any) => c.originalName === 'Payment Method').detectedType).toBe('String');
    expect(cols.find((c: any) => c.originalName === 'Status').detectedType).toBe('String');
  });

  it('classifies mixed-type, ambiguous dates, invalid dates, and empty columns conservatively', async () => {
    const csv = Buffer.from(
      [
        'Mixed,AmbiguousDate,InvalidDate,EmptyCol,Dup,Dup',
        '100,03/04/2026,2026-02-30,,10,abc',
        'hello,05/06/2026,2026-13-01,,20,def',
      ].join('\n')
    );

    const res = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .attach('file', csv, 'edge_cases.csv')
      .expect(200);

    filesToCleanup.push(res.body.dataset.storagePath);
    const cols = res.body.schema.columns;
    expect(cols[0].detectedType).toBe('String');
    expect(cols[0].status).toBe('AMBIGUOUS');
    expect(cols[1].detectedType).toBe('String'); // ambiguous 03/04/2026
    expect(cols[2].detectedType).toBe('String'); // invalid calendar date
    expect(cols[3].detectedType).toBe('Unknown');
    expect(cols[3].status).toBe('EMPTY');
    expect(cols[4].originalName).toBe('Dup');
    expect(cols[4].detectedType).toBe('Integer');
    expect(cols[5].originalName).toBe('Dup');
    expect(cols[5].detectedType).toBe('String');
    expect(cols[5].headerKey).toBe('Dup_2');
  });

  it('supports schema preview, valid overrides, invalid override warnings, rejects bad types, and enforces auth', async () => {
    const csv = Buffer.from('Code,Count,Notes\n100,10,ok\n200,20,note\n');

    const uploadRes = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .attach('file', csv, 'overrides.csv')
      .expect(200);

    const datasetId = uploadRes.body.dataset.id;
    filesToCleanup.push(uploadRes.body.dataset.storagePath);
    const codeCol = uploadRes.body.schema.columns[0];
    const notesCol = uploadRes.body.schema.columns[2];

    // Unauthenticated -> 401
    await request(app).get(`/api/datasets/${datasetId}/schema`).expect(401);

    // Different user -> 403
    await request(app)
      .get(`/api/datasets/${datasetId}/schema`)
      .set('x-test-user-id', otherUserId)
      .expect(403);

    await request(app)
      .patch(`/api/datasets/${datasetId}/schema`)
      .set('x-test-user-id', otherUserId)
      .send({ overrides: { [codeCol.id]: 'String' } })
      .expect(403);

    // Owner GET schema preview
    const previewRes = await request(app)
      .get(`/api/datasets/${datasetId}/schema?sampleLimit=10`)
      .set('x-test-user-id', ownerUserId)
      .expect(200);
    expect(previewRes.body.fileName).toBe('overrides.csv');
    expect(previewRes.body.totalRows).toBe(2);
    expect(previewRes.body.sampleRows.length).toBe(2);

    // Reject unknown column or invalid target type
    await request(app)
      .patch(`/api/datasets/${datasetId}/schema`)
      .set('x-test-user-id', ownerUserId)
      .send({ overrides: { nonexistent: 'String' } })
      .expect(400);

    await request(app)
      .patch(`/api/datasets/${datasetId}/schema`)
      .set('x-test-user-id', ownerUserId)
      .send({ overrides: { [codeCol.id]: 'Currency' } })
      .expect(400);

    // Valid override + incompatible override warning (Notes -> Integer)
    const patchRes = await request(app)
      .patch(`/api/datasets/${datasetId}/schema`)
      .set('x-test-user-id', ownerUserId)
      .send({ overrides: { [codeCol.id]: 'String', [notesCol.id]: 'Integer' } })
      .expect(200);

    expect(patchRes.body.schema.status).toBe('OVERRIDDEN');
    expect(patchRes.body.schema.columns[0].selectedType).toBe('String');
    expect(patchRes.body.schema.columns[0].status).toBe('OVERRIDDEN');
    expect(patchRes.body.warnings.length).toBe(1);
    expect(patchRes.body.warnings[0].columnName).toBe('Notes');
  });

  it('handles large CSV files with bounded schema sampling without returning entire dataset', async () => {
    const lines = ['id,value,flag'];
    for (let i = 1; i <= 6000; i++) {
      lines.push(`${i},${i * 1.5},${i % 2 === 0 ? 'true' : 'false'}`);
    }
    const csv = Buffer.from(lines.join('\n'));

    const res = await request(app)
      .post('/api/datasets/upload-file')
      .set('x-test-user-id', ownerUserId)
      .attach('file', csv, 'large_6000.csv')
      .expect(200);

    filesToCleanup.push(res.body.dataset.storagePath);
    expect(res.body.summary.totalRows).toBe(6000);
    expect(res.body.summary.sampleRows.length).toBe(15); // bounded preview
    expect(res.body.schema.sampledRows).toBeLessThanOrEqual(5000); // bounded inference sample
    expect(res.body.schema.columns[0].detectedType).toBe('Integer');
    expect(res.body.schema.columns[1].detectedType).toBe('Decimal');
    expect(res.body.schema.columns[2].detectedType).toBe('Boolean');
  });
});
