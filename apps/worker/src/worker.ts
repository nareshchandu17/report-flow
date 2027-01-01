import { Worker, Queue } from 'bullmq';
import { prisma } from 'database';
import { QUEUE_NAME } from 'shared';
import processor from './processor';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6390';

console.log(JSON.stringify({ level: 'info', event: 'worker_starting', queue: QUEUE_NAME }));

const queue = new Queue(QUEUE_NAME, { connection: { url: REDIS_URL } });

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
  connection: {
    url: REDIS_URL
  },
  concurrency: Number(process.env.WORKER_CONCURRENCY) || 5,
  stalledInterval: 30_000,
  maxStalledCount: 2,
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
