import { Router, Request, Response } from 'express';
import { prisma } from 'database';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env, getJwtSecret } from '../config/env';
import { authMiddleware, extractToken, hashToken } from '../middleware/auth';

const router = Router();
const AUTH_COOKIE_NAME = 'auth_token';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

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

export default router;
