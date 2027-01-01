import request from 'supertest';
import express from 'express';
import datasetRoutes from '../routes/datasets';
import { prisma } from 'database';
import { SCHEMA_TYPES } from 'shared';
import fs from 'fs/promises';

jest.mock('../queue', () => ({
  reportQueue: {
    add: jest.fn().mockResolvedValue({ id: 'mock-bull-job-id' }),
  },
}));

jest.mock('../middleware/auth', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.currentUser = req.currentUser || { id: req.headers['x-test-user-id'] };
    next();
  },
  optionalAuthMiddleware: (_req: any, _res: any, next: any) => next(),
}));

describe('Dataset API Tests (Dynamic CSV Ingestion)', () => {
  let app: express.Application;
  let testUserId: string;
  const filesToCleanup: string[] = [];

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        name: 'Test User',
        email: `test-datasets-${Date.now()}@example.com`,
        password: 'hashedpassword',
      },
    });
    testUserId = user.id;

    app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.currentUser = { id: testUserId };
      req.log = { error: jest.fn(), info: jest.fn() };
      next();
    });

    app.use('/api/datasets', datasetRoutes);
  });

  afterAll(async () => {
    for (const filePath of filesToCleanup) {
      await fs.unlink(filePath).catch(() => {});
    }
    await prisma.reportJob.deleteMany({ where: { userId: testUserId } });
    await prisma.order.deleteMany({ where: { dataset: { userId: testUserId } } });
    await prisma.dataset.deleteMany({ where: { userId: testUserId } });
    await prisma.user.delete({ where: { id: testUserId } });
  });

  describe('POST /api/datasets/upload (dynamic preview)', () => {
    it('should accept arbitrary Employees CSV without fixed order columns', async () => {
      const csv = `name,department,salary\nAlice,Engineering,120000\nBob,Sales,95000`;

      const response = await request(app)
        .post('/api/datasets/upload')
        .send({ csvData: csv })
        .expect(200);

      expect(response.body.rowCount).toBe(2);
      expect(response.body.validRowCount).toBe(2);
      expect(response.body.invalidRowCount).toBe(0);
      expect(response.body.columns).toEqual(['name', 'department', 'salary']);
      expect(response.body.sampleRows[0]).toEqual({
        name: 'Alice',
        department: 'Engineering',
        salary: '120000',
      });
    });

    it('should handle UTF-8 BOM, quoted values, commas inside quotes, and missing cells', async () => {
      const csv = `\uFEFFproduct,price,quantity,category,stock\n"Widget, Pro",49.99,10,"Home & Garden",100\n"Basic ""Lite""",19.50,,Electronics,`;

      const response = await request(app)
        .post('/api/datasets/upload')
        .send({ csvData: csv })
        .expect(200);

      expect(response.body.columns).toEqual(['product', 'price', 'quantity', 'category', 'stock']);
      expect(response.body.rowCount).toBe(2);
      expect(response.body.sampleRows[0].product).toBe('Widget, Pro');
      expect(response.body.sampleRows[1].product).toBe('Basic "Lite"');
      expect(response.body.sampleRows[1].quantity).toBe('');
      expect(response.body.sampleRows[1].stock).toBe('');
    });

    it('should disambiguate duplicate headers safely without dropping columns', async () => {
      const csv = `id,amount,amount,status\n1,100,200,PAID`;

      const response = await request(app)
        .post('/api/datasets/upload')
        .send({ csvData: csv })
        .expect(200);

      expect(response.body.columns).toEqual(['id', 'amount', 'amount_2', 'status']);
      expect(response.body.duplicateHeaders.length).toBe(1);
      expect(response.body.sampleRows[0]).toEqual({
        id: '1',
        amount: '100',
        amount_2: '200',
        status: 'PAID',
      });
    });

    it('should track mismatched column counts as invalid rows without crashing', async () => {
      const csv = `name,city,country\nAlice,NYC,USA\nBob,London\nCharlie,Paris,France,Extra`;

      const response = await request(app)
        .post('/api/datasets/upload')
        .send({ csvData: csv })
        .expect(200);

      expect(response.body.rowCount).toBe(3);
      expect(response.body.validRowCount).toBe(1);
      expect(response.body.invalidRowCount).toBe(2);
      expect(response.body.invalidRowDetails.length).toBe(2);
    });

    it('should reject empty CSV', async () => {
      const response = await request(app)
        .post('/api/datasets/upload')
        .send({ csvData: '' })
        .expect(400);

      expect(response.body.error).toHaveProperty('code', 'EMPTY_CSV');
    });

    it('should reject malformed CSV with unclosed quotes', async () => {
      const csv = `name,description\nAlice,"Unclosed quote`;

      const response = await request(app)
        .post('/api/datasets/upload')
        .send({ csvData: csv })
        .expect(400);

      expect(response.body.error).toHaveProperty('code', 'MALFORMED_CSV');
    });
  });

  describe('POST /api/datasets/upload-file (multipart dynamic upload)', () => {
    it('should store file reference on disk and enqueue CSV_REPORT job', async () => {
      const csv = Buffer.from('transaction_id,date,amount,payment_method,status\nTXN-1,2026-01-01,250.00,CARD,SETTLED\n');

      const response = await request(app)
        .post('/api/datasets/upload-file')
        .field('name', 'Transactions')
        .field('generateReport', 'true')
        .attach('file', csv, 'transactions.csv')
        .expect(202);

      expect(response.body.dataset.schemaType).toBe(SCHEMA_TYPES.DYNAMIC);
      expect(response.body.dataset.storagePath).toBeUndefined();
      expect(response.body.dataset.sourceFileName).toBe('transactions.csv');
      expect(response.body.summary.headers).toEqual([
        'transaction_id',
        'date',
        'amount',
        'payment_method',
        'status',
      ]);
      expect(response.body.jobId).toBeTruthy();
      expect(response.body.status).toBe('QUEUED');

      const stored = await prisma.dataset.findUnique({ where: { id: response.body.dataset.id } });
      expect(stored?.storagePath).toBeTruthy();
      if (stored?.storagePath) filesToCleanup.push(stored.storagePath);
    });
  });

  describe('POST /api/datasets/create', () => {
    it('should create dynamic dataset without columnMapping', async () => {
      const csvData = `name,age,city\nAlice,30,Berlin\nBob,25,Tokyo`;

      const response = await request(app)
        .post('/api/datasets/create')
        .send({
          name: 'People',
          currency: 'USD',
          csvData,
        })
        .expect(200);

      expect(response.body.dataset.schemaType).toBe(SCHEMA_TYPES.DYNAMIC);
      expect(response.body.dataset.storagePath).toBeUndefined();
      expect(response.body.columns).toEqual(['name', 'age', 'city']);
      expect(response.body.importedCount).toBe(2);

      const stored = await prisma.dataset.findUnique({ where: { id: response.body.dataset.id } });
      expect(stored?.storagePath).toBeTruthy();
      if (stored?.storagePath) filesToCleanup.push(stored.storagePath);
    });

    it('should still support legacy order import when explicit columnMapping is provided', async () => {
      const csvData = `date,amount,status,customerName\n2024-01-01,100.00,COMPLETED,John Doe\n2024-01-02,150.50,PENDING,Jane Smith`;

      const response = await request(app)
        .post('/api/datasets/create')
        .send({
          name: 'Legacy Test Dataset',
          currency: 'USD',
          csvData,
          columnMapping: {
            date: 'date',
            amount: 'amount',
            status: 'status',
            customerName: 'customerName',
          },
        })
        .expect(200);

      expect(response.body.dataset.schemaType).toBe(SCHEMA_TYPES.LEGACY);
      expect(response.body.importedCount).toBe(2);

      const orders = await prisma.order.findMany({
        where: { datasetId: response.body.dataset.id },
      });
      expect(orders.length).toBe(2);
    });

    it('should reject legacy order rows with invalid amount, date, or status', async () => {
      const csvData = `date,amount,status,customerName\nnot-a-date,abc,BOGUS,John Doe`;

      const response = await request(app)
        .post('/api/datasets/create')
        .send({
          name: 'Bad Orders',
          currency: 'USD',
          csvData,
          columnMapping: {
            date: 'date',
            amount: 'amount',
            status: 'status',
            customerName: 'customerName',
          },
        })
        .expect(400);

      expect(response.body.error.code).toBe('INVALID_ORDER_ROW');
    });
  });
});
