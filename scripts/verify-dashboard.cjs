const puppeteer = require("puppeteer");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");

async function verifyDashboard() {
  let server;
  if (process.argv.includes("--start")) {
    server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "-p", "3005", "-H", "127.0.0.1"], {
      cwd: path.join(__dirname, "../apps/web"), windowsHide: true, stdio: "inherit",
    });
  }
  try {
    if (server) {
      let ready = false;
      for (let attempt = 0; attempt < 90; attempt++) {
        try {
          const response = await fetch("http://127.0.0.1:3005", { signal: AbortSignal.timeout(5000) });
          if (response.ok) { ready = true; break; }
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      if (!ready) throw new Error("Dashboard server did not become ready.");
    }
    await checkDashboard();
  } finally {
    if (server) server.kill();
  }
}

async function checkDashboard() {
  const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined);
  const browser = await puppeteer.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("auth_token", "dashboard-test");
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (!url.startsWith("http://localhost:4000/api/")) return originalFetch(input, init);
        const dataset = { id: "test", name: "Retail sales", currency: "USD", rowCount: 120 };
        const revenueByDate = Array.from({ length: 120 }, (_, i) => ({
          date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
          revenue: 4000 + (i % 9) * 650 + i * 22,
          orders: 8 + i % 9,
        }));
        const result = url.includes("/datasets") ? [dataset] : {
          datasetId: "test", datasetName: dataset.name, currency: "USD",
          kpis: { totalRevenue: 976320, totalOrders: 1440, avgOrderValue: 678, completedOrders: 1245, completionRate: 86.5 },
          revenueByDate,
          revenueByCategory: ["Acme Retail", "Northstar Co.", "Summit Supply", "Atlas Markets", "Evergreen Goods"].map((category, i) => ({ category, revenue: 220000 - i * 29000, orders: 100 })),
          ordersByStatus: [
            { status: "COMPLETED", count: 1245, percent: 86.5, amount: 800000 },
            { status: "PENDING", count: 140, percent: 9.7, amount: 100000 },
            { status: "CANCELLED", count: 55, percent: 3.8, amount: 76320 },
          ],
          topOrders: Array.from({ length: 10 }, (_, i) => ({ id: "order-" + i, customerName: "Acme Retail", amount: 9000 - i * 250, status: "COMPLETED", createdAt: "2026-04-20T12:00:00Z" })),
        };
        return Promise.resolve(new Response(JSON.stringify(result), { status: 200, headers: { "Content-Type": "application/json" } }));
      };
    });
    await page.goto(process.env.DASHBOARD_URL || "http://127.0.0.1:3005", { waitUntil: "networkidle2", timeout: 90000 });
    await page.waitForSelector("table tbody tr", { timeout: 30000 });
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(await page.$eval("h1", el => el.textContent), "Sales performance");
    assert.equal(await page.$$eval("tbody tr", rows => rows.length), 5);
    const screenshotDir = process.env.DASHBOARD_SCREENSHOT_DIR || os.tmpdir();
    await page.screenshot({ path: path.join(screenshotDir, "reportflow-dashboard-desktop.png"), fullPage: true });
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent === "Show all").click());
    assert.equal(await page.$$eval("tbody tr", rows => rows.length), 10);
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent.trim() === "All time").click());
    await page.evaluate(() => [...document.querySelectorAll("button")].find(el => el.textContent.trim() === "Last 30 days").click());
    await page.waitForSelector("table tbody tr");
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await new Promise(resolve => setTimeout(resolve, 500));
    await page.screenshot({ path: path.join(screenshotDir, "reportflow-dashboard-mobile.png"), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    console.log("Dashboard desktop and mobile checks passed.");
  } finally {
    await browser.close();
  }
}

verifyDashboard().catch(err => { console.error(err); process.exitCode = 1; });
