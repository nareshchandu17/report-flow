/**
 * End-to-end smoke verification against a running ReportFlow API + Worker + PostgreSQL + Redis stack.
 * Usage: npm run test:e2e
 */
const fs = require('fs');
const path = require('path');

const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!process.env[k]) process.env[k] = v;
  }
}

const API = process.env.E2E_API_URL || 'http://localhost:4000/api';
const HEALTH_URL = API.replace(/\/api\/?$/, '/health');

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function extractAuthCookie(res) {
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  const raw = setCookies.find((c) => c && c.startsWith('auth_token='));
  return { raw, pair: raw ? raw.split(';')[0] : null };
}

(async () => {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  const email = `e2e-smoke-${Date.now()}@example.com`;
  const password = 'StrongPassword123!';
  let userId = null;

  try {
    const healthRes = await fetch(HEALTH_URL);
    const healthBody = await healthRes.json();
    assert(healthRes.status === 200 && healthBody.checks?.database === 'ok' && healthBody.checks?.redis === 'ok', 'Health check failed');

    const regRes = await fetch(`${API}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'E2E Smoke User', email, password }),
    });
    const regBody = await regRes.json();
    const regCookie = extractAuthCookie(regRes);
    assert(regRes.status === 201 && /httponly/i.test(regCookie.raw || ''), 'Register HttpOnly cookie failed');
    userId = regBody.user.id;

    const meRes = await fetch(`${API}/auth/me`, { headers: { Cookie: regCookie.pair } });
    assert(meRes.status === 200, '/auth/me failed');

    const csvContent = 'product,price,quantity\nKeyboard,79.99,10\nMouse,24.50,25\n';
    const form = new FormData();
    form.append('name', 'E2E Catalog');
    form.append('file', new Blob([csvContent], { type: 'text/csv' }), 'catalog.csv');
    const upRes = await fetch(`${API}/datasets/upload-file`, {
      method: 'POST',
      headers: { Cookie: regCookie.pair },
      body: form,
    });
    const upBody = await upRes.json();
    assert(upRes.status === 200 && upBody.dataset?.storagePath === undefined, 'CSV upload or storagePath sanitization failed');
    const datasetId = upBody.dataset.id;

    const prevRes = await fetch(`${API}/reports/preview?datasetId=${datasetId}`, { headers: { Cookie: regCookie.pair } });
    const prevBody = await prevRes.json();
    assert(prevRes.status === 200 && prevBody.mode === 'dynamic' && prevBody.totalRows === 2, 'Dynamic preview failed');

    const repRes = await fetch(`${API}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: regCookie.pair },
      body: JSON.stringify({
        reportType: 'CSV_REPORT',
        datasetId,
        layoutConfig: {
          widgets: prevBody.suggestedWidgets,
          theme: { preset: 'executive_slate', primaryColor: '#1E293B', accentColor: '#3B82F6', fontFamily: 'Helvetica', showPageNumbers: true },
          branding: { companyName: 'E2E Corp', footerText: 'Smoke Test' },
        },
      }),
    });
    const repBody = await repRes.json();
    assert(repRes.status === 202 && repBody.jobId, 'Report enqueue failed');

    let status = 'QUEUED';
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const sRes = await fetch(`${API}/reports/${repBody.jobId}`, { headers: { Cookie: regCookie.pair } });
      const sBody = await sRes.json();
      status = sBody.status;
      if (status === 'COMPLETED' || status === 'FAILED') break;
    }
    assert(status === 'COMPLETED', `Report job failed (status=${status})`);

    const dlRes = await fetch(`${API}/reports/${repBody.jobId}/download`, { headers: { Cookie: regCookie.pair } });
    const pdfBuf = Buffer.from(await dlRes.arrayBuffer());
    assert(dlRes.status === 200 && pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-', 'PDF download invalid');

    const outRes = await fetch(`${API}/auth/logout`, { method: 'POST', headers: { Cookie: regCookie.pair } });
    assert(outRes.status === 200, 'Logout failed');

    const afterRes = await fetch(`${API}/auth/me`, { headers: { Cookie: regCookie.pair } });
    assert(afterRes.status === 401, 'Revoked token must return 401');

    console.log('✅ E2E smoke test passed (auth, HttpOnly cookie, CSV, preview, streamed PDF, revocation)');
  } finally {
    if (userId) {
      await prisma.revokedToken.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
})().catch((err) => {
  console.error('❌ E2E failed:', err.message);
  process.exit(1);
});
