import request from 'supertest';
import express from 'express';
import reportRoutes from '../routes/reports';
import authRoutes from '../routes/auth';
import { env } from '../config/env';
import { prisma } from 'database';
import { JOB_STATUS, REPORT_TYPES, SCHEMA_TYPES } from 'shared';
import fs from 'fs/promises';
import path from 'path';

jest.mock('../queue', () => ({
  reportQueue: {
    add: jest.fn().mockResolvedValue({ id: 'mock-bull-job-id' }),
  },
}));

jest.mock('../middleware/auth', () => {
  const { createHash } = require('crypto');
  return {
    authMiddleware: (req: any, res: any, next: any) => {
      const uid = req.headers['x-test-user-id'];
      if (!uid) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing auth' } });
      req.currentUser = { id: String(uid) };
      next();
    },
    optionalAuthMiddleware: (_req: any, _res: any, next: any) => next(),
    hashToken: (token: string) => createHash('sha256').update(token).digest('hex'),
    extractToken: () => ({}),
  };
});

describe('Phase 5: Security Hardening & Ownership Enforcement', () => {
  let app: express.Application;
  let ownerUserId: string;
  let attackerUserId: string;
  let datasetId: string;
  let reportJobId: string;
  let tmpPdfPath: string;

  beforeAll(async () => {
    const owner = await prisma.user.create({
      data: { name: 'Sec Owner', email: `sec-owner-${Date.now()}@example.com`, password: 'hash' },
    });
    const attacker = await prisma.user.create({
      data: { name: 'Sec Attacker', email: `sec-attacker-${Date.now()}@example.com`, password: 'hash' },
    });
    ownerUserId = owner.id;
    attackerUserId = attacker.id;

    await fs.mkdir(env.REPORTS_STORAGE_DIR, { recursive: true });
    tmpPdfPath = path.join(env.REPORTS_STORAGE_DIR, `sec-test-${Date.now()}.pdf`);
    await fs.writeFile(tmpPdfPath, '%PDF-1.4\n%test\n', 'ascii');

    const dataset = await prisma.dataset.create({
      data: {
        userId: ownerUserId,
        name: 'Private Dataset',
        currency: 'USD',
        rowCount: 1,
        schemaType: SCHEMA_TYPES.DYNAMIC,
      },
    });
    datasetId = dataset.id;

    const now = new Date();
    const job = await prisma.reportJob.create({
      data: {
        userId: ownerUserId,
        datasetId,
        reportType: REPORT_TYPES.CSV_REPORT,
        fromDate: now,
        toDate: now,
        status: JOB_STATUS.COMPLETED,
        progress: 100,
      },
    });
    reportJobId = job.id;

    const artifact = await prisma.reportArtifact.create({
      data: {
        jobId: reportJobId,
        fileName: 'private\r\n"report.pdf',
        storagePath: tmpPdfPath,
        mimeType: 'application/pdf',
        fileSize: 15,
      },
    });
    await prisma.reportJob.update({
      where: { id: reportJobId },
      data: { artifactId: artifact.id },
    });

    app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.log = { error: jest.fn(), info: jest.fn() };
      next();
    });
    app.use('/api/reports', reportRoutes);
    app.use('/api/auth', authRoutes);
  });

  afterAll(async () => {
    await fs.unlink(tmpPdfPath).catch(() => {});
    await prisma.reportArtifact.deleteMany({ where: { jobId: reportJobId } });
    await prisma.reportJob.deleteMany({ where: { id: reportJobId } });
    await prisma.dataset.deleteMany({ where: { id: datasetId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, attackerUserId] } } });
  });

  it('requires authentication on PDF downloads (401 without auth)', async () => {
    await request(app).get(`/api/reports/${reportJobId}/download`).expect(401);
  });

  it('blocks unauthorized users from downloading another user report (403)', async () => {
    await request(app)
      .get(`/api/reports/${reportJobId}/download`)
      .set('x-test-user-id', attackerUserId)
      .expect(403);
  });

  it('allows owner to download PDF with sanitized Content-Disposition header', async () => {
    const res = await request(app)
      .get(`/api/reports/${reportJobId}/download`)
      .set('x-test-user-id', ownerUserId)
      .expect(200);

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-disposition']).not.toMatch(/[\r\n]/);
    expect(res.headers['content-disposition']).toContain('attachment; filename=');
  });

  it('blocks unauthorized dataset access on /api/reports/preview (403)', async () => {
    await request(app)
      .get(`/api/reports/preview?type=SALES_SUMMARY&fromDate=2026-01-01&toDate=2026-12-31&datasetId=${datasetId}`)
      .set('x-test-user-id', attackerUserId)
      .expect(403);
  });

  it('does not leak internal storagePath in GET /api/reports/:id', async () => {
    const res = await request(app)
      .get(`/api/reports/${reportJobId}`)
      .set('x-test-user-id', ownerUserId)
      .expect(200);
    expect(res.body.dataset?.storagePath).toBeUndefined();
  });

  it('returns 409 on duplicate email registration and 400 on invalid email/short password', async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';
    const uniqueEmail = `dup-${Date.now()}@example.com`;
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Bad', email: 'not-an-email', password: '123' })
      .expect(400);

    await request(app)
      .post('/api/auth/register')
      .send({ name: 'First', email: uniqueEmail, password: 'strongpassword123' })
      .expect(201);

    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Second', email: uniqueEmail, password: 'strongpassword123' })
      .expect(409);

    await prisma.user.deleteMany({ where: { email: uniqueEmail } });
  });
});
