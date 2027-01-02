import path from 'path';
import fs from 'fs';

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
  return path.resolve(startDir, '../../../..');
}

const REPO_ROOT = findRepoRoot(__dirname);

function loadRootEnvFile(): void {
  const envPath = path.join(REPO_ROOT, '.env');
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

export interface AppEnv {
  PORT: number;
  NODE_ENV: string;
  JWT_SECRET: string;
  DATABASE_URL: string;
  REDIS_URL: string;
  CORS_ORIGINS: string[];
  COOKIE_SAME_SITE: 'lax' | 'strict' | 'none';
  COOKIE_SECURE: boolean;
  REPORTS_STORAGE_DIR: string;
  UPLOAD_DIR: string;
  LOGOS_STORAGE_DIR: string;
  LOG_LEVEL: string;
  APP_URL: string;
  BREVO_API_KEY: string;
  EMAIL_FROM: string;
  EMAIL_FROM_NAME: string;
}

function parseSameSite(raw: string | undefined, isProd: boolean): 'lax' | 'strict' | 'none' {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'strict' || val === 'none' || val === 'lax') return val;
  return isProd ? 'none' : 'lax';
}

const isProd = process.env.NODE_ENV === 'production';

function parseOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) {
    return ['http://localhost:3005', 'http://localhost:3000'];
  }
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || !secret.trim()) {
    throw new Error('Missing required environment variable: JWT_SECRET');
  }
  if (process.env.NODE_ENV === 'production' && secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
  return secret;
}

export const env: AppEnv = {
  PORT: Number(process.env.PORT) || 4000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  get JWT_SECRET() {
    return getJwtSecret();
  },
  DATABASE_URL: process.env.DATABASE_URL || '',
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6390',
  CORS_ORIGINS: parseOrigins(process.env.CORS_ORIGIN),
  COOKIE_SAME_SITE: parseSameSite(process.env.COOKIE_SAME_SITE, isProd),
  COOKIE_SECURE: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProd,
  REPORTS_STORAGE_DIR: process.env.REPORTS_STORAGE_DIR
    ? path.resolve(process.env.REPORTS_STORAGE_DIR)
    : path.join(REPO_ROOT, 'apps', 'worker', 'storage', 'reports'),
  UPLOAD_DIR: process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.join(REPO_ROOT, 'storage', 'uploads'),
  LOGOS_STORAGE_DIR: process.env.LOGOS_STORAGE_DIR
    ? path.resolve(process.env.LOGOS_STORAGE_DIR)
    : path.join(REPO_ROOT, 'storage', 'logos'),
  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  APP_URL: (process.env.APP_URL || 'http://localhost:3005').replace(/\/+$/, ''),
  BREVO_API_KEY: process.env.BREVO_API_KEY || '',
  EMAIL_FROM: process.env.EMAIL_FROM || '',
  EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME || 'ReportFlow',
};

export function validateEnvOrExit(): void {
  const missing: string[] = [];
  if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
    missing.push('JWT_SECRET');
  }
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
      missing.push('DATABASE_URL');
    }
    if (!process.env.REDIS_URL || !process.env.REDIS_URL.trim()) {
      missing.push('REDIS_URL');
    }
    if (!process.env.CORS_ORIGIN || !process.env.CORS_ORIGIN.trim()) {
      missing.push('CORS_ORIGIN');
    }
    if (!process.env.APP_URL || !process.env.APP_URL.trim()) {
      missing.push('APP_URL');
    }
    if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) {
      console.error(
        JSON.stringify({
          level: 'fatal',
          event: 'env_validation_failed',
          message: 'JWT_SECRET must be at least 32 characters in production',
        })
      );
      process.exit(1);
    }
  }
  if (missing.length > 0) {
    console.error(
      JSON.stringify({
        level: 'fatal',
        event: 'env_validation_failed',
        missing,
        message: `Missing required environment variable(s): ${missing.join(', ')}`,
      })
    );
    process.exit(1);
  }
}
