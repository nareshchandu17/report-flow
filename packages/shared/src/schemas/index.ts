import { z } from 'zod';
import { ReportLayoutConfigSchema } from '../layout';

export const FormulaMetricSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(64),
  expression: z.string().trim().min(1).max(500),
  description: z.string().max(200).optional(),
});

export type FormulaMetricDTO = z.infer<typeof FormulaMetricSchema>;

export const ReportConfigSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  selectedColumnIds: z.array(z.string()).max(200).optional(),
  includeStats: z.object({
    numeric: z.boolean().default(true),
    categorical: z.boolean().default(true),
    date: z.boolean().default(true),
  }).optional(),
  includeCharts: z.boolean().optional(),
  previewRows: z.number().int().min(5).max(100).optional(),
  formulas: z.array(FormulaMetricSchema).max(20).optional(),
  sections: z.object({
    executiveOverview: z.boolean().default(true),
    schemaOverview: z.boolean().default(true),
    statisticalSummary: z.boolean().default(true),
    visualAnalytics: z.boolean().default(true),
    dataPreview: z.boolean().default(true),
    processingSummary: z.boolean().default(true),
  }).optional(),
});

export type ReportConfigDTO = z.infer<typeof ReportConfigSchema>;

export const CreateReportSchema = z.object({
  reportType: z.enum(['SALES_SUMMARY', 'ORDER_ANALYTICS', 'CSV_REPORT'], {
    errorMap: () => ({ message: 'Invalid report type. Must be SALES_SUMMARY, ORDER_ANALYTICS, or CSV_REPORT' })
  }),
  datasetId: z.string().uuid({ message: 'Invalid dataset ID' }),
  templateId: z.string().uuid({ message: 'Invalid template ID' }).optional(),
  layoutConfig: ReportLayoutConfigSchema.optional(),
  fromDate: z.string().optional().refine((val) => {
    if (val === undefined) return true;
    const date = new Date(val);
    return !isNaN(date.getTime());
  }, { message: 'Invalid fromDate. Must be a valid date string' }),
  toDate: z.string().optional().refine((val) => {
    if (val === undefined) return true;
    const date = new Date(val);
    return !isNaN(date.getTime());
  }, { message: 'Invalid toDate. Must be a valid date string' }),
  config: ReportConfigSchema.optional(),
}).refine((data) => {
  if (data.reportType === 'CSV_REPORT') return true;
  return !!data.fromDate && !!data.toDate;
}, {
  message: 'fromDate and toDate are required for legacy report types',
  path: ['fromDate']
}).refine((data) => {
  if (!data.fromDate || !data.toDate) return true;
  const from = new Date(data.fromDate);
  const to = new Date(data.toDate);
  return from <= to;
}, {
  message: 'fromDate must be before or equal to toDate',
  path: ['toDate']
});

export type CreateReportDTO = z.infer<typeof CreateReportSchema>;

export const PaginationSchema = z.object({
  page: z.string().optional().default('1').transform((val) => {
    const num = parseInt(val, 10);
    return isNaN(num) || num < 1 ? 1 : num;
  }),
  limit: z.string().optional().default('10').transform((val) => {
    const num = parseInt(val, 10);
    return isNaN(num) || num < 1 || num > 100 ? 10 : num;
  }),
});

export type PaginationDTO = z.infer<typeof PaginationSchema>;
