import { generateBrandedPDF } from '../pdf/branded-generator';
import { DEFAULT_REPORT_LAYOUT_CONFIG, ReportAnalyticsData, ReportLayoutConfig, THEME_PRESETS } from 'shared';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082',
  'hex'
);

describe('Branded Multi-Chart PDF Generator', () => {
  it('generates a valid PDF with custom theme, reordered widgets, multi-charts, and embedded PNG logo', async () => {
    const tmpLogo = path.join(os.tmpdir(), `test-logo-${Date.now()}.png`);
    await fs.writeFile(tmpLogo, VALID_PNG);

    try {
      const analytics: ReportAnalyticsData = {
        datasetId: 'ds-1',
        datasetName: 'Q2 Sales Dataset',
        currency: 'USD',
        dateRange: '2026-04-01 - 2026-06-30',
        kpis: {
          totalRevenue: 15250.5,
          totalOrders: 42,
          avgOrderValue: 363.11,
          completedOrders: 38,
          completionRate: 90.5,
        },
        revenueByDate: [
          { date: '2026-04-01', orders: 5, revenue: 1200 },
          { date: '2026-05-01', orders: 15, revenue: 5400 },
          { date: '2026-06-01', orders: 22, revenue: 8650.5 },
        ],
        revenueByCategory: [
          { category: 'Acme Corp', orders: 12, revenue: 7200 },
          { category: 'Globex', orders: 8, revenue: 4300 },
          { category: 'Initech', orders: 6, revenue: 2150.5 },
        ],
        ordersByStatus: [
          { status: 'COMPLETED', count: 38, amount: 14100, percent: 90.5 },
          { status: 'PENDING', count: 4, amount: 1150.5, percent: 9.5 },
        ],
        topOrders: [
          { id: 'o1', customerName: 'Acme Corp', amount: 2400, status: 'COMPLETED', createdAt: '2026-06-12T10:00:00.000Z' },
          { id: 'o2', customerName: 'Globex', amount: 1850, status: 'COMPLETED', createdAt: '2026-05-21T14:00:00.000Z' },
        ],
      };

      // Reorder widgets and apply Editorial Noir theme
      const layout: ReportLayoutConfig = {
        widgets: [...DEFAULT_REPORT_LAYOUT_CONFIG.widgets].reverse(),
        theme: { ...THEME_PRESETS.editorial_noir.theme },
        branding: {
          companyName: 'Acme Analytics',
          logoAssetId: null,
          footerText: 'Confidential Board Report',
        },
      };

      const pdfBuf = await generateBrandedPDF({ analytics, layout, logoPath: tmpLogo });
      expect(pdfBuf.slice(0, 5).toString('ascii')).toBe('%PDF-');
      expect(pdfBuf.length).toBeGreaterThan(2000);
    } finally {
      await fs.unlink(tmpLogo).catch(() => {});
    }
  });
});
