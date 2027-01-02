import { Router, Request, Response } from 'express';
import { prisma } from 'database';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import { env, getJwtSecret } from '../config/env';
import { authMiddleware, extractToken, hashToken } from '../middleware/auth';
import { sendPasswordResetEmail, sendVerificationEmail } from '../lib/email';

const router = Router();
const AUTH_COOKIE_NAME = 'auth_token';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function setAuthCookie(res: Response, token: string): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
    maxAge: SEVEN_DAYS_MS,
  });
}

function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
  });
}

const RegisterSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email: z.string().trim().email('Invalid email format').max(255).toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const LoginSchema = z.object({
  email: z.string().trim().email('Invalid email format').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

// POST /api/auth/register
router.post('/register', async (req: Request, res: Response) => {
  try {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }

    const { name, email, password } = parsed.data;

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({
        error: { code: 'USER_EXISTS', message: 'Email is already registered' },
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: { name, email, password: hashedPassword },
      select: { id: true, name: true, email: true },
    });

    // Fire verification email asynchronously (non-blocking for registration)
    const rawVerifyToken = randomBytes(32).toString('hex');
    await prisma.emailVerificationToken
      .create({
        data: {
          tokenHash: hashToken(rawVerifyToken),
          userId: user.id,
          expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS),
        },
      })
      .then(() =>
        sendVerificationEmail({
          toEmail: user.email,
          toName: user.name,
          verifyUrl: `${env.APP_URL}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`,
        })
      )
      .catch((err) => {
        req.log?.warn({ err, userId: user.id }, 'Email verification send skipped or failed');
      });

    const token = jwt.sign({ userId: user.id }, getJwtSecret(), { expiresIn: '7d' });
    setAuthCookie(res, token);

    res.status(201).json({ token, user });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return res.status(409).json({
        error: { code: 'USER_EXISTS', message: 'Email is already registered' },
      });
    }
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// POST /api/auth/login
router.post('/login', async (req: Request, res: Response) => {
  try {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }

    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.password) {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' },
      });
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' },
      });
    }

    const token = jwt.sign({ userId: user.id }, getJwtSecret(), { expiresIn: '7d' });
    setAuthCookie(res, token);

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// POST /api/auth/logout — revoke token in PostgreSQL and clear HttpOnly cookie
router.post('/logout', async (req: Request, res: Response) => {
  try {
    const { token } = extractToken(req);
    if (token) {
      let userId: string | undefined;
      let expiresAt = new Date(Date.now() + SEVEN_DAYS_MS);
      try {
        const decoded = jwt.verify(token, getJwtSecret()) as { userId?: string; exp?: number };
        userId = decoded.userId;
        if (typeof decoded.exp === 'number') {
          expiresAt = new Date(decoded.exp * 1000);
        }
      } catch {
        // Token may already be expired/invalid — still clear cookie
      }

      const tokenHash = hashToken(token);
      await prisma.revokedToken
        .upsert({
          where: { tokenHash },
          update: {},
          create: { tokenHash, userId, expiresAt },
        })
        .catch(() => {});
    }
    clearAuthCookie(res);
    res.json({ success: true });
  } catch (error) {
    clearAuthCookie(res);
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
  }
});

// GET /api/auth/me — verify current HttpOnly cookie session
router.get('/me', authMiddleware, (req: Request, res: Response) => {
  res.json({ user: req.currentUser });
});

// DELETE /api/auth/me — permanently delete current user account and cascade all owned data
router.delete('/me', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = req.currentUser.id;
    await prisma.$transaction([
      prisma.revokedToken.deleteMany({ where: { userId } }),
      prisma.user.delete({ where: { id: userId } }),
    ]);
    clearAuthCookie(res);
    res.json({ success: true });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to delete account' } });
  }
});

const ForgotPasswordSchema = z.object({
  email: z.string().trim().email('Invalid email format').max(255).toLowerCase(),
});

const ResetPasswordSchema = z.object({
  token: z.string().trim().min(32, 'Invalid reset token').max(256),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

// POST /api/auth/forgot-password — always returns generic 200 to prevent email enumeration
router.post('/forgot-password', async (req: Request, res: Response) => {
  const genericResponse = {
    success: true,
    message: 'If an account exists for that email, a password reset link has been sent.',
  };

  try {
    const parsed = ForgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }

    const { email } = parsed.data;
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, name: true, email: true },
    });

    if (user) {
      const rawToken = randomBytes(32).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

      await prisma.$transaction([
        prisma.passwordResetToken.updateMany({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: new Date() },
        }),
        prisma.passwordResetToken.create({
          data: {
            tokenHash,
            userId: user.id,
            expiresAt,
          },
        }),
      ]);

      const resetUrl = `${env.APP_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;
      await sendPasswordResetEmail({
        toEmail: user.email,
        toName: user.name,
        resetUrl,
      }).catch((err) => {
        req.log?.error({ err, userId: user.id }, 'Password reset email delivery error');
      });
    }

    res.json(genericResponse);
  } catch (error) {
    req.log?.error(error);
    res.json(genericResponse);
  }
});

// POST /api/auth/reset-password — verifies token hash & expiry, updates password, revokes old sessions
router.post('/reset-password', async (req: Request, res: Response) => {
  try {
    const parsed = ResetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
      });
    }

    const { token, password } = parsed.data;
    const tokenHash = hashToken(token);
    const now = new Date();

    const resetRecord = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });

    if (!resetRecord || resetRecord.usedAt !== null || resetRecord.expiresAt <= now) {
      return res.status(400).json({
        error: {
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'This password reset link is invalid or has expired.',
        },
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: resetRecord.userId },
        data: { password: hashedPassword },
      }),
      prisma.passwordResetToken.updateMany({
        where: { userId: resetRecord.userId, usedAt: null },
        data: { usedAt: now },
      }),
    ]);

    // Revoke caller's current JWT session if present
    const { token: currentJwt } = extractToken(req);
    if (currentJwt) {
      let expiresAt = new Date(Date.now() + SEVEN_DAYS_MS);
      try {
        const decoded = jwt.verify(currentJwt, getJwtSecret()) as { exp?: number };
        if (typeof decoded.exp === 'number') {
          expiresAt = new Date(decoded.exp * 1000);
        }
      } catch {
        // Ignore invalid/expired cookie
      }
      await prisma.revokedToken
        .upsert({
          where: { tokenHash: hashToken(currentJwt) },
          update: {},
          create: {
            tokenHash: hashToken(currentJwt),
            userId: resetRecord.userId,
            expiresAt,
          },
        })
        .catch(() => {});
    }

    clearAuthCookie(res);
    res.json({ success: true, message: 'Password reset successfully. Please sign in.' });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to reset password' } });
  }
});

const VerifyEmailSchema = z.object({
  token: z.string().trim().min(32, 'Invalid verification token').max(256),
});

// POST /api/auth/verify-email
router.post('/verify-email', async (req: Request, res: Response) => {
  try {
    const parsed = VerifyEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'Invalid verification token' },
      });
    }

    const tokenHash = hashToken(parsed.data.token);
    const now = new Date();
    const record = await prisma.emailVerificationToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });

    if (!record || record.usedAt !== null || record.expiresAt <= now) {
      return res.status(400).json({
        error: {
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'This verification link is invalid or has expired.',
        },
      });
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: record.userId },
        data: { emailVerifiedAt: now },
      }),
      prisma.emailVerificationToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      }),
    ]);

    res.json({ success: true, message: 'Email verified successfully.' });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to verify email' } });
  }
});

// POST /api/auth/resend-verification
router.post('/resend-verification', authMiddleware, async (req: Request, res: Response) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.currentUser.id },
      select: { id: true, name: true, email: true, emailVerifiedAt: true },
    });
    if (!user) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } });
    }
    if (user.emailVerifiedAt) {
      return res.json({ success: true, alreadyVerified: true, message: 'Email is already verified.' });
    }

    const rawToken = randomBytes(32).toString('hex');
    await prisma.$transaction([
      prisma.emailVerificationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      }),
      prisma.emailVerificationToken.create({
        data: {
          tokenHash: hashToken(rawToken),
          userId: user.id,
          expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS),
        },
      }),
    ]);

    await sendVerificationEmail({
      toEmail: user.email,
      toName: user.name,
      verifyUrl: `${env.APP_URL}/verify-email?token=${encodeURIComponent(rawToken)}`,
    });

    res.json({ success: true, message: 'Verification email sent.' });
  } catch (error) {
    req.log?.error(error);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to send verification email' } });
  }
});

export default router;
