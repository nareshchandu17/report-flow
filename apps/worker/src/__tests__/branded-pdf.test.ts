import { generateBrandedPDF, generateBrandedDynamicPDF } from '../pdf/branded-generator';
import {
  DEFAULT_REPORT_LAYOUT_CONFIG,
  DatasetAnalyticsAccumulator,
  DatasetSchemaMetadata,
  DynamicReportData,
  FormulaMetricDefinition,
  ReportAnalyticsData,
  ReportLayoutConfig,
  THEME_PRESETS,
  buildDynamicWidgetsFromSchema,
  createFormulaLookup,
  evaluateFormulasForRow,
  resolveAndValidateFormulas,
} from 'shared';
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

  it('builds dynamic schema-aware widgets and renders a valid branded dynamic CSV PDF with formulas', async () => {
    const schema: DatasetSchemaMetadata = {
      status: 'DETECTED',
      sampledRows: 3,
      sampleLimit: 5000,
      detectedAt: '2026-06-01T00:00:00.000Z',
      columns: [
        {
          id: 'col_product',
          headerKey: 'product',
          originalName: 'product',
          detectedType: 'String',
          selectedType: 'String',
          nonEmptyCount: 3,
          missingCount: 0,
          sampleValues: ['Widget', 'Gadget'],
          confidence: 1,
          status: 'DETECTED',
          sampledRowCount: 3,
        },
        {
          id: 'col_price',
          headerKey: 'price',
          originalName: 'price',
          detectedType: 'Decimal',
          selectedType: 'Decimal',
          nonEmptyCount: 3,
          missingCount: 0,
          sampleValues: ['10.5', '25'],
          confidence: 1,
          status: 'DETECTED',
          sampledRowCount: 3,
        },
        {
          id: 'col_qty',
          headerKey: 'quantity',
          originalName: 'quantity',
          detectedType: 'Integer',
          selectedType: 'Integer',
          nonEmptyCount: 3,
          missingCount: 0,
          sampleValues: ['2', '4'],
          confidence: 1,
          status: 'DETECTED',
          sampledRowCount: 3,
        },
        {
          id: 'col_date',
          headerKey: 'sale_date',
          originalName: 'sale_date',
          detectedType: 'Date',
          selectedType: 'Date',
          nonEmptyCount: 3,
          missingCount: 0,
          sampleValues: ['2026-01-01', '2026-02-01'],
          confidence: 1,
          status: 'DETECTED',
          sampledRowCount: 3,
        },
      ],
    };

    const formulas: FormulaMetricDefinition[] = [
      { id: 'f_rev', name: 'revenue', expression: 'price * quantity' },
    ];
    const resolution = resolveAndValidateFormulas(schema.columns, formulas);
    expect(resolution.valid).toBe(true);

    const combinedSchema: DatasetSchemaMetadata = {
      ...schema,
      columns: [...schema.columns, ...resolution.derivedColumns],
    };
    const rows = [
      { product: 'Widget', price: '10.5', quantity: '2', sale_date: '2026-01-01' },
      { product: 'Gadget', price: '25', quantity: '4', sale_date: '2026-02-01' },
      { product: 'Widget', price: '12', quantity: '3', sale_date: '2026-03-01' },
    ];

    const lookup = createFormulaLookup(schema.columns, resolution.ordered);
    const acc = new DatasetAnalyticsAccumulator(combinedSchema);
    const augmentedRows = rows.map((row, idx) => {
      const res = evaluateFormulasForRow(row, idx + 1, schema.columns, resolution.ordered, lookup);
      acc.addRow(res.augmentedRow, true);
      return res.augmentedRow;
    });

    const widgets = buildDynamicWidgetsFromSchema(combinedSchema, formulas);
    expect(widgets.some((w) => w.type === 'dynamic_kpi_summary')).toBe(true);
    expect(widgets.some((w) => w.type === 'dynamic_formula_summary')).toBe(true);
    expect(widgets.some((w) => w.type === 'dynamic_date_trend_chart')).toBe(true);
    expect(widgets.some((w) => w.type === 'dynamic_numeric_stats')).toBe(true);
    expect(widgets.some((w) => w.type === 'dynamic_categorical_chart')).toBe(true);
    expect(widgets.some((w) => w.type === 'dynamic_data_preview')).toBe(true);

    const dynamicData: DynamicReportData = {
      title: 'Sales CSV Report',
      datasetName: 'Dynamic Sales CSV',
      sourceFileName: 'sales.csv',
      generatedAt: '2026-06-01T00:00:00.000Z',
      headers: combinedSchema.columns.map((c) => c.headerKey),
      originalHeaders: combinedSchema.columns.map((c) => (c.isCalculated ? `${c.originalName} [calc]` : c.originalName)),
      duplicateHeaders: [],
      columnCount: combinedSchema.columns.length,
      totalRows: rows.length,
      validRows: rows.length,
      invalidRows: 0,
      emptyLinesSkipped: 0,
      previewLimit: 10,
      previewRows: augmentedRows,
      invalidRowDetails: [],
      schemaStatus: 'DETECTED',
      schemaColumns: combinedSchema.columns,
      analytics: acc.buildAnalytics(),
      formulas,
      formulaSummary: { totalEvaluated: 3, errorCount: 0, errorsByMetric: {}, sampleErrors: [] },
    };

    const layout: ReportLayoutConfig = {
      widgets,
      theme: { ...THEME_PRESETS.corporate_cobalt.theme },
      branding: {
        companyName: 'Dynamic Corp',
        logoAssetId: null,
        footerText: 'Generated dynamically',
      },
    };

    const pdfBuf = await generateBrandedDynamicPDF({ data: dynamicData, layout, logoPath: null });
    expect(pdfBuf.slice(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(2000);
  });
});
