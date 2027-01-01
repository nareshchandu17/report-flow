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
  JWT_SECRET: string;
  DATABASE_URL: string;
  REDIS_URL: string;
  CORS_ORIGINS: string[];
  REPORTS_STORAGE_DIR: string;
  UPLOAD_DIR: string;
  LOGOS_STORAGE_DIR: string;
  LOG_LEVEL: string;
}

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
  return secret;
}

export const env: AppEnv = {
  PORT: Number(process.env.PORT) || 4000,
  get JWT_SECRET() {
    return getJwtSecret();
  },
  DATABASE_URL: process.env.DATABASE_URL || 'file:./report.db',
  REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6390',
  CORS_ORIGINS: parseOrigins(process.env.CORS_ORIGIN),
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
};

export function validateEnvOrExit(): void {
  const missing: string[] = [];
  if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
    missing.push('JWT_SECRET');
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
