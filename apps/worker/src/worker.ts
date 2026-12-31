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

// Handle graceful shutdown
const shutdown = async (signal: string) => {
  console.log(JSON.stringify({ level: 'info', event: 'worker_shutdown_start', signal }));
  await worker.close().catch(() => {});
  await queue.close().catch(() => {});
  await prisma.$disconnect().catch(() => {});
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
