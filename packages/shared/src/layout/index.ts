import { z } from 'zod';
import type { DatasetAnalytics } from '../analytics/engine';
import type { ChartSpec } from '../analytics/charts';
import type { DatasetSchemaMetadata } from '../schema/inference';
import type { FormulaEvaluationSummary, FormulaMetricDefinition } from '../formulas/engine';

export const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

export const REPORT_WIDGET_TYPES = [
  // Legacy Order widgets
  'kpi_summary',
  'revenue_trend_chart',
  'category_bar_chart',
  'status_donut_chart',
  'top_orders_table',
  // Dynamic CSV widgets
  'dynamic_kpi_summary',
  'dynamic_numeric_stats',
  'dynamic_categorical_chart',
  'dynamic_date_trend_chart',
  'dynamic_formula_summary',
  'dynamic_data_preview',
  // Shared
  'executive_notes',
] as const;

export type ReportWidgetType = (typeof REPORT_WIDGET_TYPES)[number];

export const THEME_PRESET_NAMES = [
  'executive_slate',
  'editorial_noir',
  'minimal_ivory',
  'corporate_cobalt',
] as const;

export type ThemePresetName = (typeof THEME_PRESET_NAMES)[number];

export const FONT_FAMILIES = ['Helvetica', 'Times-Roman', 'Courier'] as const;
export type ReportFontFamily = (typeof FONT_FAMILIES)[number];

export const ReportWidgetSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(REPORT_WIDGET_TYPES),
  title: z.string().trim().min(1).max(80),
  colSpan: z.union([z.literal(1), z.literal(2)]).default(2),
  visible: z.boolean().default(true),
  config: z
    .object({
      limit: z.number().int().min(1).max(50).optional(),
      text: z.string().max(2000).optional(),
      chartStyle: z.enum(['line', 'area', 'bar']).optional(),
      columnId: z.string().min(1).max(128).optional(),
      metricId: z.string().min(1).max(128).optional(),
    })
    .optional(),
});

export type ReportWidgetConfig = z.infer<typeof ReportWidgetSchema>;

export const ReportThemeSchema = z.object({
  preset: z.enum(THEME_PRESET_NAMES),
  primaryColor: z.string().regex(HEX_COLOR_REGEX, 'primaryColor must be a 6-digit hex color (e.g. #2563EB)'),
  accentColor: z.string().regex(HEX_COLOR_REGEX, 'accentColor must be a 6-digit hex color (e.g. #0F172A)'),
  fontFamily: z.enum(FONT_FAMILIES),
  showPageNumbers: z.boolean().default(true),
});

export type ReportThemeConfig = z.infer<typeof ReportThemeSchema>;

export const ReportBrandingSchema = z.object({
  companyName: z.string().trim().min(1).max(100),
  logoAssetId: z.string().uuid().nullable().optional(),
  footerText: z.string().max(160).optional(),
});

export type ReportBrandingConfig = z.infer<typeof ReportBrandingSchema>;

export const ReportLayoutConfigSchema = z.object({
  widgets: z.array(ReportWidgetSchema).min(1).max(20),
  theme: ReportThemeSchema,
  branding: ReportBrandingSchema,
});

export type ReportLayoutConfig = z.infer<typeof ReportLayoutConfigSchema>;

export const THEME_PRESETS: Record<
  ThemePresetName,
  { label: string; description: string; theme: ReportThemeConfig }
> = {
  executive_slate: {
    label: 'Executive Slate',
    description: 'Deep slate authority with cool steel blue highlights',
    theme: {
      preset: 'executive_slate',
      primaryColor: '#1E293B',
      accentColor: '#3B82F6',
      fontFamily: 'Helvetica',
      showPageNumbers: true,
    },
  },
  editorial_noir: {
    label: 'Editorial Noir',
    description: 'High-contrast charcoal with warm amber accents and serif headings',
    theme: {
      preset: 'editorial_noir',
      primaryColor: '#18181B',
      accentColor: '#D97706',
      fontFamily: 'Times-Roman',
      showPageNumbers: true,
    },
  },
  minimal_ivory: {
    label: 'Minimal Ivory',
    description: 'Crisp monochrome typography with restrained emerald accents',
    theme: {
      preset: 'minimal_ivory',
      primaryColor: '#374151',
      accentColor: '#059669',
      fontFamily: 'Helvetica',
      showPageNumbers: true,
    },
  },
  corporate_cobalt: {
    label: 'Corporate Cobalt',
    description: 'Classic cobalt blue with crisp violet-slate secondary tones',
    theme: {
      preset: 'corporate_cobalt',
      primaryColor: '#1D4ED8',
      accentColor: '#0EA5E9',
      fontFamily: 'Helvetica',
      showPageNumbers: true,
    },
  },
};

export const DEFAULT_REPORT_LAYOUT_CONFIG: ReportLayoutConfig = {
  widgets: [
    {
      id: 'w-kpi',
      type: 'kpi_summary',
      title: 'Key Performance Indicators',
      colSpan: 2,
      visible: true,
    },
    {
      id: 'w-trend',
      type: 'revenue_trend_chart',
      title: 'Revenue Trend',
      colSpan: 2,
      visible: true,
      config: { chartStyle: 'area' },
    },
    {
      id: 'w-category',
      type: 'category_bar_chart',
      title: 'Revenue by Customer',
      colSpan: 1,
      visible: true,
    },
    {
      id: 'w-status',
      type: 'status_donut_chart',
      title: 'Orders by Status',
      colSpan: 1,
      visible: true,
    },
    {
      id: 'w-top-orders',
      type: 'top_orders_table',
      title: 'Top Orders',
      colSpan: 2,
      visible: true,
      config: { limit: 10 },
    },
    {
      id: 'w-notes',
      type: 'executive_notes',
      title: 'Executive Summary',
      colSpan: 2,
      visible: true,
      config: {
        text: 'This report summarizes key performance trends and order activity for the selected dataset.',
      },
    },
  ],
  theme: { ...THEME_PRESETS.executive_slate.theme },
  branding: {
    companyName: 'ReportFlow',
    logoAssetId: null,
    footerText: 'Generated by ReportFlow',
  },
};

export interface ReportAnalyticsData {
  mode?: 'legacy';
  datasetId: string;
  datasetName: string;
  currency: string;
  dateRange: string;
  kpis: {
    totalRevenue: number;
    totalOrders: number;
    avgOrderValue: number;
    completedOrders: number;
    completionRate: number; // 0..100
  };
  revenueByDate: Array<{ date: string; orders: number; revenue: number }>;
  revenueByCategory: Array<{ category: string; orders: number; revenue: number }>;
  ordersByStatus: Array<{ status: string; count: number; amount: number; percent: number }>;
  topOrders: Array<{ id: string; customerName: string; amount: number; status: string; createdAt: string }>;
}

export interface DynamicBuilderAnalyticsData {
  mode: 'dynamic';
  datasetId: string;
  datasetName: string;
  sourceFileName: string;
  currency: string;
  dateRange: string;
  schemaStatus: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  schema: DatasetSchemaMetadata;
  analytics: DatasetAnalytics;
  charts: ChartSpec[];
  formulas: FormulaMetricDefinition[];
  formulaSummary?: FormulaEvaluationSummary;
  previewHeaders: string[];
  previewOriginalHeaders: string[];
  previewRows: Record<string, string>[];
  suggestedWidgets: ReportWidgetConfig[];
}

export type BuilderPreviewData = ReportAnalyticsData | DynamicBuilderAnalyticsData;

export function buildDynamicWidgetsFromSchema(
  schema: DatasetSchemaMetadata,
  formulas: FormulaMetricDefinition[] = []
): ReportWidgetConfig[] {
  const widgets: ReportWidgetConfig[] = [
    {
      id: 'dw-kpi',
      type: 'dynamic_kpi_summary',
      title: 'Dataset Overview',
      colSpan: 2,
      visible: true,
    },
  ];

  if (formulas.length > 0) {
    widgets.push({
      id: 'dw-formulas',
      type: 'dynamic_formula_summary',
      title: 'Calculated Metrics',
      colSpan: 2,
      visible: true,
    });
  }

  const dateCols = schema.columns.filter((c) => c.selectedType === 'Date' || c.selectedType === 'DateTime');
  if (dateCols.length > 0) {
    const col = dateCols[0];
    widgets.push({
      id: `dw-date-${col.id}`.slice(0, 64),
      type: 'dynamic_date_trend_chart',
      title: `${col.originalName} Trend`.slice(0, 80),
      colSpan: 2,
      visible: true,
      config: { columnId: col.id, chartStyle: 'area' },
    });
  }

  const numericCols = schema.columns.filter((c) => c.selectedType === 'Integer' || c.selectedType === 'Decimal');
  numericCols.slice(0, 2).forEach((col, idx) => {
    widgets.push({
      id: `dw-num-${idx + 1}-${col.id}`.slice(0, 64),
      type: 'dynamic_numeric_stats',
      title: `${col.originalName}${col.isCalculated ? ' (calc)' : ''} Distribution`.slice(0, 80),
      colSpan: numericCols.length === 1 ? 2 : 1,
      visible: true,
      config: { columnId: col.id, chartStyle: 'bar' },
    });
  });

  const catCols = schema.columns.filter((c) => c.selectedType === 'String' || c.selectedType === 'Boolean');
  catCols.slice(0, 2).forEach((col, idx) => {
    widgets.push({
      id: `dw-cat-${idx + 1}-${col.id}`.slice(0, 64),
      type: 'dynamic_categorical_chart',
      title: `${col.originalName} Breakdown`.slice(0, 80),
      colSpan: catCols.length === 1 ? 2 : 1,
      visible: true,
      config: { columnId: col.id, chartStyle: 'bar' },
    });
  });

  widgets.push({
    id: 'dw-preview',
    type: 'dynamic_data_preview',
    title: 'Data Preview',
    colSpan: 2,
    visible: true,
    config: { limit: 10 },
  });

  widgets.push({
    id: 'dw-notes',
    type: 'executive_notes',
    title: 'Executive Summary',
    colSpan: 2,
    visible: true,
    config: {
      text: 'This report summarizes the uploaded CSV dataset, inferred column types, calculated metrics, and statistical distributions.',
    },
  });

  return widgets;
}

export const CreateTemplateSchema = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(100),
  description: z.string().trim().max(300).optional(),
  layoutConfig: ReportLayoutConfigSchema,
  isDefault: z.boolean().optional(),
});

export const UpdateTemplateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(300).optional(),
  layoutConfig: ReportLayoutConfigSchema.optional(),
  isDefault: z.boolean().optional(),
});
