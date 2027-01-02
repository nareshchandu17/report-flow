import fs from 'fs';
import path from 'path';
import { Worker, Queue } from 'bullmq';
import { prisma } from 'database';
import { QUEUE_NAME } from 'shared';
import processor from './processor';

function findRepoRoot(startDir: string): string {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 10; i++) {
    if (fs.existsSync(path.join(dir, 'docker-compose.yml'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir, '../../..');
}

function loadRootEnvFile(): void {
  const envPath = path.join(findRepoRoot(__dirname), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadRootEnvFile();

if (process.env.NODE_ENV === 'production') {
  const missing: string[] = [];
  if (!process.env.DATABASE_URL?.trim()) missing.push('DATABASE_URL');
  if (!process.env.REDIS_URL?.trim()) missing.push('REDIS_URL');
  if (missing.length > 0) {
    console.error(JSON.stringify({ level: 'fatal', event: 'env_validation_failed', missing }));
    process.exit(1);
  }
}

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6390';
const isTlsRedis = REDIS_URL.startsWith('rediss://');
const redisConnection = {
  url: REDIS_URL,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  ...(isTlsRedis ? { tls: {} } : {}),
};

console.log(JSON.stringify({ level: 'info', event: 'worker_starting', queue: QUEUE_NAME }));

const queue = new Queue(QUEUE_NAME, { connection: redisConnection });

// Register nightly cron job only when DAILY_REPORT_USER_EMAIL is configured
if (process.env.DAILY_REPORT_USER_EMAIL) {
  queue
    .add(
      'schedule-daily-sales-report',
      {},
      {
        repeat: {
          pattern: '0 0 * * *',
        },
        jobId: 'daily-sales-report',
      }
    )
    .catch((err) => {
      console.error(JSON.stringify({ level: 'error', event: 'cron_schedule_failed', error: err?.message }));
    });
}

const worker = new Worker(QUEUE_NAME, processor, {
  connection: redisConnection,
  concurrency: Number(process.env.WORKER_CONCURRENCY) || 5,
  stalledInterval: 30_000,
  maxStalledCount: 2,
});

queue.on('error', (err) => {
  console.error(JSON.stringify({ level: 'error', event: 'queue_error', error: err?.message }));
});

worker.on('error', (err) => {
  console.error(JSON.stringify({ level: 'error', event: 'worker_error', error: err?.message }));
});

worker.on('completed', (job) => {
  console.log(JSON.stringify({ level: 'info', event: 'job_completed', bullJobId: job.id, reportJobId: job.data?.jobId }));
});

worker.on('failed', (job, err) => {
  console.error(JSON.stringify({ level: 'error', event: 'job_failed', bullJobId: job?.id, reportJobId: job?.data?.jobId, attemptsMade: job?.attemptsMade, error: err?.message }));
});

worker.on('stalled', (jobId) => {
  console.warn(JSON.stringify({ level: 'warn', event: 'job_stalled', bullJobId: jobId }));
});

// Periodically prune expired auth/reset/verification tokens so PostgreSQL never accumulates stale entries
const pruneExpiredTokens = async () => {
  try {
    const now = new Date();
    const [revoked, resets, verifications] = await Promise.all([
      prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.passwordResetToken.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { not: null } }] } }),
      prisma.emailVerificationToken.deleteMany({ where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { not: null } }] } }),
    ]);
    const total = revoked.count + resets.count + verifications.count;
    if (total > 0) {
      console.log(
        JSON.stringify({
          level: 'info',
          event: 'tokens_pruned',
          revoked: revoked.count,
          passwordReset: resets.count,
          emailVerification: verifications.count,
        })
      );
    }
  } catch (err: any) {
    console.warn(JSON.stringify({ level: 'warn', event: 'tokens_prune_failed', error: err?.message }));
  }
};
void pruneExpiredTokens();
const pruneTimer = setInterval(pruneExpiredTokens, 24 * 60 * 60 * 1000);
pruneTimer.unref();

// Handle graceful shutdown with a 10s force-exit safety timer
let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', event: 'worker_shutdown_start', signal }));

  const forceTimer = setTimeout(() => {
    console.error(JSON.stringify({ level: 'error', event: 'worker_shutdown_forced_timeout', signal }));
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  try {
    await worker.close().catch(() => {});
    await queue.close().catch(() => {});
    await prisma.$disconnect().catch(() => {});
  } finally {
    clearTimeout(forceTimer);
  }
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
