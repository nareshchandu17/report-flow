import express from 'express';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { prisma } from 'database';
import authRoutes from '../routes/auth';
import { hashToken } from '../middleware/auth';

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

describe('Password Reset Flow (Forgot & Reset Password)', () => {
  const email = `reset-test-${Date.now()}@example.com`;
  const oldPassword = 'OldPassword123!';
  const newPassword = 'NewPassword456!';
  let userId: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-at-least-32-characters-long';
    const user = await prisma.user.create({
      data: {
        name: 'Reset Tester',
        email,
        password: await bcrypt.hash(oldPassword, 10),
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.passwordResetToken.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.revokedToken.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('returns generic 200 for unknown email (no enumeration) and creates hashed token for existing user', async () => {
    const unknownRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: `nonexistent-${Date.now()}@example.com` })
      .expect(200);
    expect(unknownRes.body.success).toBe(true);

    const knownRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email })
      .expect(200);
    expect(knownRes.body.message).toBe(unknownRes.body.message);

    const tokens = await prisma.passwordResetToken.findMany({ where: { userId, usedAt: null } });
    expect(tokens.length).toBe(1);
    const ttlMinutes = (tokens[0].expiresAt.getTime() - tokens[0].createdAt.getTime()) / 60000;
    expect(ttlMinutes).toBeGreaterThan(28);
    expect(ttlMinutes).toBeLessThanOrEqual(31);
  });

  it('rejects invalid and expired reset tokens with 400', async () => {
    const fakeToken = randomBytes(32).toString('hex');
    const invalidRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: fakeToken, password: newPassword })
      .expect(400);
    expect(invalidRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');

    const expiredToken = randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: {
        tokenHash: hashToken(expiredToken),
        userId,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: expiredToken, password: newPassword })
      .expect(400);
    expect(expiredRes.body.error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('resets password with valid token, marks token used, rejects reuse, and updates login credentials', async () => {
    const rawToken = randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: {
        tokenHash: hashToken(rawToken),
        userId,
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    });

    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, password: newPassword })
      .expect(200);
    expect(resetRes.body.success).toBe(true);

    // Token cannot be reused
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, password: 'AnotherPassword789!' })
      .expect(400);

    // Old password rejected, new password succeeds
    await request(app)
      .post('/api/auth/login')
      .send({ email, password: oldPassword })
      .expect(401);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: newPassword })
      .expect(200);
    expect(loginRes.body.user.email).toBe(email);
  });
});
