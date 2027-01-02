/**
 * Combined API + BullMQ Worker entrypoint for single-service free-tier hosting (e.g., Render Free).
 * Keeps both processes alive under one supervisor, forwards shutdown signals, and exits non-zero
 * if either process dies unexpectedly so the platform can restart cleanly.
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const repoRoot = path.resolve(__dirname, '..');

// Ensure local storage directories exist on ephemeral free-tier filesystems
for (const dir of [
  process.env.UPLOAD_DIR || path.join(repoRoot, 'storage', 'uploads'),
  process.env.LOGOS_STORAGE_DIR || path.join(repoRoot, 'storage', 'logos'),
  process.env.REPORTS_STORAGE_DIR || path.join(repoRoot, 'apps', 'worker', 'storage', 'reports'),
]) {
  fs.mkdirSync(dir, { recursive: true });
}

const processes = [
  { name: 'api', entry: path.join(repoRoot, 'apps', 'api', 'dist', 'apps', 'api', 'src', 'server.js') },
  { name: 'worker', entry: path.join(repoRoot, 'apps', 'worker', 'dist', 'worker.js') },
];

const children = [];
let shuttingDown = false;

function stopAll(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', event: 'combined_shutdown', signal }));
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
  const forceTimer = setTimeout(() => process.exit(0), 10_000);
  forceTimer.unref();
}

for (const proc of processes) {
  console.log(JSON.stringify({ level: 'info', event: 'combined_spawning', service: proc.name }));
  const child = spawn(process.execPath, [proc.entry], {
    cwd: repoRoot,
    env: process.env,
    stdio: 'inherit',
  });
  children.push(child);

  child.on('exit', (code, signal) => {
    console.log(JSON.stringify({ level: 'info', event: 'combined_child_exit', service: proc.name, code, signal }));
    if (!shuttingDown) {
      stopAll('SIGTERM');
      process.exit(code && code !== 0 ? code : 1);
    }
  });
}

process.on('SIGTERM', () => stopAll('SIGTERM'));
process.on('SIGINT', () => stopAll('SIGINT'));
