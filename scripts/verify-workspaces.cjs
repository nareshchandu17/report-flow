const puppeteer = require("puppeteer");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");

async function run() {
  const baseUrl = process.env.WORKSPACE_URL || "http://127.0.0.1:3015";
  const server = process.env.WORKSPACE_URL ? null : spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "-p", "3015", "-H", "127.0.0.1"], {
    cwd: path.join(__dirname, "../apps/web"), windowsHide: true, stdio: "inherit",
  });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(baseUrl + "/reports", { signal: AbortSignal.timeout(5000) })).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (!ready) throw new Error("Web server did not start.");
    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    browser = await puppeteer.launch({ headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined) });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 1000 });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("auth_token", "test");
      const original = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = String(input);
        if (!url.startsWith("http://localhost:4000/api/")) return original(input, init);
        const dataset = { id: "test", name: "Retail sales", currency: "USD", rowCount: 100 };
        const analytics = {
          datasetId: "test", datasetName: dataset.name, currency: "USD", dateRange: "All Time",
          kpis: { totalRevenue: 20000, totalOrders: 100, avgOrderValue: 200, completedOrders: 80, completionRate: 80 },
          revenueByDate: [{ date: "2026-01-01", revenue: 8000, orders: 40 }, { date: "2026-02-01", revenue: 12000, orders: 60 }],
          revenueByCategory: [{ category: "Acme", revenue: 20000, orders: 100 }],
          ordersByStatus: [{ status: "COMPLETED", count: 80, percent: 80, amount: 16000 }],
          topOrders: [{ id: "a", customerName: "Acme", amount: 200, status: "COMPLETED", createdAt: "2026-01-01T12:00:00Z" }],
        };
        const result = url.includes("/datasets") ? [dataset] : url.includes("/reports/preview") ? analytics
          : url.includes("/templates") ? [] : url.includes("/branding") ? []
          : { total: 1, data: [{ id: "report-1", reportType: "SALES_SUMMARY", status: "COMPLETED", createdAt: "2026-01-01T12:00:00Z", dataset }] };
        return Promise.resolve(new Response(JSON.stringify(result), { status: 200, headers: { "Content-Type": "application/json" } }));
      };
    });
    for (const route of ["reports", "builder"]) {
      await page.goto(baseUrl + "/" + route, { waitUntil: "networkidle2", timeout: 90000 });
      await page.waitForSelector("h1");
      if (route === "reports") await page.waitForSelector('a[href="/reports/report-1"]');
      else await page.waitForSelector("#add-section");
      if (process.env.CHECK_CONTRAST) {
        const findings = await page.evaluate(() => {
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          function rgba(value) {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = value;
            ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data);
          }
          function blend(top, bottom) {
            const a = top[3] / 255;
            return top.slice(0, 3).map((v, i) => v * a + bottom[i] * (1 - a)).concat(255);
          }
          function lum(rgb) {
            const c = rgb.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
            return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
          }
          const results = [];
          for (const el of document.querySelectorAll("body *")) {
            const text = Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent.trim()).join(" ").trim();
            if (!text || el.closest("svg, script, style, [disabled]") || !el.getClientRects().length) continue;
            const style = getComputedStyle(el);
            if (style.visibility === "hidden" || style.display === "none") continue;
            const chain = [];
            for (let p = el; p; p = p.parentElement) chain.unshift(p);
            let bg = [255, 255, 255, 255];
            for (const p of chain) bg = blend(rgba(getComputedStyle(p).backgroundColor), bg);
            const fg = blend(rgba(style.color), bg);
            const a = lum(fg), b = lum(bg);
            const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
            const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
            if (ratio < (large ? 3 : 4.5)) results.push({ text: text.slice(0, 55), ratio: +ratio.toFixed(2), color: style.color, bg: bg.slice(0, 3).map(Math.round) });
          }
          return results;
        });
        console.log(route + " contrast findings:", JSON.stringify(findings));
      }
      assert.equal(await page.$eval("h1", el => el.textContent), route === "reports" ? "Reports" : "Report builder");
      if (process.env.WORKSPACE_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.WORKSPACE_SCREENSHOT_DIR, route + "-review.png"), fullPage: true });
      }
      if (route === "builder") {
        await page.evaluate(() => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Branding").click());
        assert.equal(await page.$eval('button[aria-pressed="true"]', el => el.textContent.trim()), "Branding");
        await page.click('button[aria-label="Focus on preview"]');
        await page.waitForSelector('button[aria-label="Show editing controls"]');
        await page.click('button[aria-label="Show editing controls"]');
        await page.evaluate(() => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Layout").click());
      }
      await page.setViewport({ width: 390, height: 844 });
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, route + " mobile overflow");
      await page.setViewport({ width: 1440, height: 1000 });
    }
    console.log("Reports and Builder desktop/mobile checks passed.");
  } finally {
    if (browser) await browser.close();
    if (server) server.kill();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
