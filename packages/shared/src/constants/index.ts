export const REPORT_TYPES = {
  SALES_SUMMARY: 'SALES_SUMMARY',
  ORDER_ANALYTICS: 'ORDER_ANALYTICS',
  CSV_REPORT: 'CSV_REPORT',
} as const;

export const SCHEMA_TYPES = {
  LEGACY: 'LEGACY',
  DYNAMIC: 'DYNAMIC',
} as const;

export const JOB_STATUS = {
  QUEUED: 'QUEUED',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;

export const QUEUE_NAME = 'report-generation-queue';

export const CSV_LIMITS = {
  MAX_FILE_SIZE_BYTES: 25 * 1024 * 1024, // 25 MB
  MAX_ROWS: 100_000,
  MAX_COLUMNS: 200,
  PREVIEW_ROWS: 50,
  SAMPLE_INVALID_ROWS: 20,
} as const;
