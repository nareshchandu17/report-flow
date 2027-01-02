import express from 'express';
import cors from 'cors';
import pinoHttp from 'pino-http';
import { prisma } from 'database';
import { env, validateEnvOrExit } from './config/env';
import { reportQueue } from './queue';
import authRoutes from './routes/auth';
import reportRoutes from './routes/reports';
import datasetRoutes from './routes/datasets';
import templateRoutes from './routes/templates';
import brandingRoutes from './routes/branding';

validateEnvOrExit();

const app = express();
const trustProxyRaw = process.env.TRUST_PROXY;
app.set(
  'trust proxy',
  trustProxyRaw === undefined
    ? 1
    : trustProxyRaw === 'false'
    ? false
    : /^\d+$/.test(trustProxyRaw)
    ? Number(trustProxyRaw)
    : trustProxyRaw
);

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Redis-backed distributed fixed-window rate limiter (INCR + PEXPIRE)
function createRateLimiter(bucket: string, maxRequests: number, windowMs: number) {
  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || 'unknown';
    const key = `rl:${bucket}:${ip}`;
    try {
      const client = (await reportQueue.client) as any;
      const count = Number(await client.incr(key));
      if (count === 1) {
        await client.pexpire(key, windowMs);
      }
      if (count > maxRequests) {
        return res.status(429).json({
          error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
        });
      }
      next();
    } catch (err) {
      // Fail-open on transient Redis hiccup without leaking memory
      req.log?.warn({ err, bucket }, 'Rate limiter Redis unavailable; allowing request');
      next();
    }
  };
}

app.use(
  cors({
    origin: env.CORS_ORIGINS,
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(
  pinoHttp({
    level: env.LOG_LEVEL,
    autoLogging: true,
    redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password', 'req.body.csvData'],
  })
);

app.use('/api/auth/login', createRateLimiter('auth_login', 20, 60_000));
app.use('/api/auth/register', createRateLimiter('auth_register', 10, 60_000));
app.use('/api/auth/forgot-password', createRateLimiter('auth_forgot_password', 5, 15 * 60_000));
app.use('/api/auth/reset-password', createRateLimiter('auth_reset_password', 10, 15 * 60_000));
app.use('/api/auth/resend-verification', createRateLimiter('auth_resend_verify', 3, 15 * 60_000));
app.use('/api/auth', authRoutes);
app.use('/api/datasets/upload-file', createRateLimiter('csv_upload', 20, 60_000));
app.use('/api/datasets', datasetRoutes);
app.use('/api/templates', templateRoutes);
app.post('/api/branding/logo', createRateLimiter('logo_upload', 20, 60_000));
app.use('/api/branding', brandingRoutes);
app.get('/api/reports/preview', createRateLimiter('report_preview', 60, 60_000));
app.post('/api/reports', createRateLimiter('report_create', 30, 60_000));
app.use('/api/reports', reportRoutes);

app.get('/health', async (_req, res) => {
  const checks: { database: string; redis: string } = {
    database: 'unknown',
    redis: 'unknown',
  };
  let healthy = true;

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = 'ok';
  } catch {
    checks.database = 'error';
    healthy = false;
  }

  try {
    const client = await reportQueue.client;
    const pong = await (client as any).ping();
    checks.redis = pong === 'PONG' ? 'ok' : 'error';
    if (checks.redis !== 'ok') healthy = false;
  } catch {
    checks.redis = 'error';
    healthy = false;
  }

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    uptime: Math.round(process.uptime()),
    checks,
  });
});

// JSON 404 catch-all
app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
});

// Error handling middleware
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({
      error: { code: 'INVALID_JSON', message: 'Malformed JSON request body' },
    });
  }
  if (err?.status && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({
      error: { code: 'CLIENT_ERROR', message: err.message || 'Invalid request' },
    });
  }
  req.log?.error(err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred' } });
});

const server = app.listen(env.PORT, () => {
  console.log(JSON.stringify({ level: 'info', event: 'api_started', port: env.PORT }));
});

const shutdown = async (signal: string) => {
  console.log(JSON.stringify({ level: 'info', event: 'api_shutdown_start', signal }));
  const forceTimer = setTimeout(() => {
    console.error(JSON.stringify({ level: 'error', event: 'api_shutdown_forced_timeout' }));
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    await reportQueue.close().catch(() => {});
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
