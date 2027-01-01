import { Request, Response, NextFunction } from 'express';
import { prisma } from 'database';
import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';
import { getJwtSecret } from '../config/env';

declare global {
  namespace Express {
    interface Request {
      currentUser: {
        id: string;
        name: string;
        email: string;
        createdAt: Date;
      };
    }
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function extractToken(req: Request): { token?: string; invalidCookie?: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.substring(7).trim();
    if (bearer) return { token: bearer };
  }

  if (req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)(?:auth_token|token)=([^;]+)/);
    if (match) {
      try {
        return { token: decodeURIComponent(match[1]) };
      } catch {
        return { invalidCookie: true };
      }
    }
  }

  return {};
}

export const authMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token, invalidCookie } = extractToken(req);

    if (invalidCookie || !token) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Missing or invalid authorization credentials' },
      });
    }

    let secret: string;
    try {
      secret = getJwtSecret();
    } catch {
      req.log?.error('JWT_SECRET is not configured');
      return res.status(500).json({
        error: { code: 'SERVER_CONFIG_ERROR', message: 'Authentication is not properly configured' },
      });
    }

    try {
      const decoded = jwt.verify(token, secret) as { userId: string };
      const tokenHash = hashToken(token);
      const revoked = await prisma.revokedToken.findUnique({ where: { tokenHash } });
      if (revoked) {
        return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Session has been revoked' } });
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, name: true, email: true, createdAt: true },
      });

      if (!user) {
        return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'User not found' } });
      }

      req.currentUser = user;
      next();
    } catch {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } });
    }
  } catch (error) {
    next(error);
  }
};
