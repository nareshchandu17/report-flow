import { Queue } from 'bullmq';
import { QUEUE_NAME } from 'shared';
import { env } from './config/env';

export const reportQueue = new Queue(QUEUE_NAME, {
  connection: {
    url: env.REDIS_URL,
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1000,
    },
    removeOnComplete: {
      age: 86_400, // keep completed jobs for 24h
      count: 1000,
    },
    removeOnFail: {
      age: 7 * 86_400, // keep failed jobs for 7d
      count: 5000,
    },
  },
});
