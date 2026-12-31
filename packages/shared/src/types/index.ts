export interface ReportData {
  title: string;
  dateRange: string;
  datasetName: string;
  currency: string;
  metrics: {
    totalRevenue: number;
    totalOrders: number;
    avgOrderValue: number;
    completedOrders: number;
  };
  tableData: any[];
}

export interface DuplicateHeaderInfo {
  original: string;
  renamedTo: string;
  index: number;
}

export interface InvalidRowDetail {
  rowNumber: number; // 1-based data row index (excluding header)
  lineNumber: number; // 1-based approximate file line number
  reason: string;
  columnCount: number;
  expectedColumnCount: number;
  rawPreview: string;
}

export interface CsvParseSummary {
  headers: string[];
  originalHeaders: string[];
  duplicateHeaders: DuplicateHeaderInfo[];
  columnCount: number;
  totalRows: number; // total non-empty data rows encountered (valid + invalid)
  validRows: number;
  invalidRows: number;
  emptyLinesSkipped: number;
  sampleRows: Record<string, string>[];
  invalidRowDetails: InvalidRowDetail[];
  truncatedByRowLimit?: boolean;
}

import type {
  ColumnSchemaMetadata,
  DatasetSchemaStatus,
  TypeValidationSummary,
} from '../schema/inference';
import type { DatasetAnalytics } from '../analytics/engine';
import type { ChartSpec } from '../analytics/charts';
import type { ReportConfigDTO } from '../schemas';
import type { FormulaEvaluationSummary, FormulaMetricDefinition } from '../formulas/engine';

export interface DynamicReportData {
  title: string;
  datasetName: string;
  sourceFileName: string;
  generatedAt: string;
  headers: string[];
  originalHeaders: string[];
  duplicateHeaders: DuplicateHeaderInfo[];
  columnCount: number;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  emptyLinesSkipped: number;
  previewLimit: number;
  previewRows: Record<string, string>[];
  invalidRowDetails: InvalidRowDetail[];
  schemaStatus?: DatasetSchemaStatus;
  schemaColumns?: ColumnSchemaMetadata[];
  typeValidation?: TypeValidationSummary;
  analytics?: DatasetAnalytics;
  charts?: ChartSpec[];
  config?: ReportConfigDTO;
  formulas?: FormulaMetricDefinition[];
  formulaSummary?: FormulaEvaluationSummary;
}
