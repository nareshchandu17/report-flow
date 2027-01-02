export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface User {
  id: string;
  name: string;
  email: string;
}

export type ColumnDataType = 'String' | 'Integer' | 'Decimal' | 'Boolean' | 'Date' | 'DateTime' | 'Unknown';
export type EditableColumnDataType = Exclude<ColumnDataType, 'Unknown'>;

export interface ColumnSchemaMetadata {
  id: string;
  headerKey: string;
  originalName: string;
  detectedType: ColumnDataType;
  selectedType: ColumnDataType;
  nonEmptyCount: number;
  missingCount: number;
  sampleValues: string[];
  confidence: number;
  status: 'DETECTED' | 'AMBIGUOUS' | 'EMPTY' | 'OVERRIDDEN';
  sampledRowCount: number;
  typeIssueCount?: number;
  isCalculated?: boolean;
  formulaId?: string;
  formulaExpression?: string;
}

export interface DatasetSchemaMetadata {
  status: 'DETECTED' | 'OVERRIDDEN';
  sampledRows: number;
  sampleLimit: number;
  detectedAt: string;
  updatedAt?: string;
  columns: ColumnSchemaMetadata[];
}

export interface Dataset {
  id: string;
  userId: string;
  name: string;
  currency: string;
  rowCount: number;
  invalidRowCount?: number;
  sourceFileName?: string | null;
  columns?: string[];
  schemaStatus?: string | null;
  schema?: DatasetSchemaMetadata | null;
  schemaType?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReportJob {
  id: string;
  reportType: string;
  status: string;
  progress: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  errorMessage?: string;
  rowsProcessed?: number | null;
  durationMs?: number | null;
  peakHeapMB?: number | null;
  downloadAvailable: boolean;
  dataset?: Dataset;
}

export interface FormulaMetric {
  id: string;
  name: string;
  expression: string;
  resultType?: ColumnDataType;
  description?: string;
}

export interface ReportConfig {
  title?: string;
  selectedColumnIds?: string[];
  includeStats?: {
    numeric: boolean;
    categorical: boolean;
    date: boolean;
  };
  includeCharts?: boolean;
  previewRows?: number;
  formulas?: FormulaMetric[];
  sections?: {
    executiveOverview: boolean;
    schemaOverview: boolean;
    statisticalSummary: boolean;
    visualAnalytics: boolean;
    dataPreview: boolean;
    processingSummary: boolean;
  };
}

const getAuthHeaders = (): Record<string, string> => {
  return {};
};

const apiFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  return fetch(input, {
    ...init,
    credentials: 'include',
  });
};

export type ReportWidgetType =
  | 'kpi_summary'
  | 'revenue_trend_chart'
  | 'category_bar_chart'
  | 'status_donut_chart'
  | 'top_orders_table'
  | 'dynamic_kpi_summary'
  | 'dynamic_numeric_stats'
  | 'dynamic_categorical_chart'
  | 'dynamic_date_trend_chart'
  | 'dynamic_formula_summary'
  | 'dynamic_data_preview'
  | 'executive_notes';

export type ThemePresetName =
  | 'executive_slate'
  | 'editorial_noir'
  | 'minimal_ivory'
  | 'corporate_cobalt';

export type ReportFontFamily = 'Helvetica' | 'Times-Roman' | 'Courier';

export interface ReportWidgetConfig {
  id: string;
  type: ReportWidgetType;
  title: string;
  colSpan: 1 | 2;
  visible: boolean;
  config?: {
    limit?: number;
    text?: string;
    chartStyle?: 'line' | 'area' | 'bar';
    columnId?: string;
    metricId?: string;
  };
}

export interface ReportLayoutConfig {
  widgets: ReportWidgetConfig[];
  theme: {
    preset: ThemePresetName;
    primaryColor: string;
    accentColor: string;
    fontFamily: ReportFontFamily;
    showPageNumbers: boolean;
  };
  branding: {
    companyName: string;
    logoAssetId?: string | null;
    footerText?: string;
  };
}

export interface ReportTemplate {
  id: string;
  name: string;
  description?: string | null;
  layoutConfig: ReportLayoutConfig;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrandLogoAsset {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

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
    completionRate: number;
  };
  revenueByDate: Array<{ date: string; orders: number; revenue: number }>;
  revenueByCategory: Array<{ category: string; orders: number; revenue: number }>;
  ordersByStatus: Array<{ status: string; count: number; amount: number; percent: number }>;
  topOrders: Array<{ id: string; customerName: string; amount: number; status: string; createdAt: string }>;
  layoutConfig?: ReportLayoutConfig;
}

export interface DynamicBuilderColumnStatsNumeric {
  columnId: string;
  headerKey: string;
  columnName: string;
  dataType: 'Integer' | 'Decimal';
  count: number;
  missingCount: number;
  invalidCount: number;
  min: number | null;
  max: number | null;
  sum: number | null;
  mean: number | null;
  median: number | null;
  stdDev: number | null;
  histogram: Array<{ label: string; start: number; end: number; count: number }>;
}

export interface DynamicBuilderColumnStatsCategorical {
  columnId: string;
  headerKey: string;
  columnName: string;
  dataType: 'String' | 'Boolean';
  count: number;
  missingCount: number;
  invalidCount: number;
  uniqueCount: number;
  isHighCardinality: boolean;
  topValues: Array<{ value: string; count: number; percent: number }>;
}

export interface DynamicBuilderColumnStatsDate {
  columnId: string;
  headerKey: string;
  columnName: string;
  dataType: 'Date' | 'DateTime';
  count: number;
  missingCount: number;
  invalidCount: number;
  earliest: string | null;
  latest: string | null;
  rangeDays: number | null;
  granularity: 'day' | 'month' | 'year' | 'none';
  buckets: Array<{ label: string; count: number }>;
}

export interface DynamicBuilderFormulaMetric {
  id: string;
  name: string;
  expression: string;
  description?: string;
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
  schema: DatasetSchemaMetadata & {
    columns: Array<ColumnSchemaMetadata & { isCalculated?: boolean; formulaId?: string; formulaExpression?: string }>;
  };
  analytics: {
    dataset: {
      totalRecords: number;
      totalColumns: number;
      processedRecords: number;
      invalidRecords: number;
      totalMissingValues: number;
      duplicateRecords: number;
      completenessPercent: number;
    };
    numeric: DynamicBuilderColumnStatsNumeric[];
    categorical: DynamicBuilderColumnStatsCategorical[];
    dates: DynamicBuilderColumnStatsDate[];
  };
  formulas: DynamicBuilderFormulaMetric[];
  formulaSummary?: {
    totalEvaluated: number;
    errorCount: number;
    errorsByMetric: Record<string, number>;
  };
  previewHeaders: string[];
  previewOriginalHeaders: string[];
  previewRows: Record<string, string>[];
  suggestedWidgets: ReportWidgetConfig[];
  layoutConfig?: ReportLayoutConfig;
}

export type BuilderPreviewData = ReportAnalyticsData | DynamicBuilderAnalyticsData;

export const api = {
  register: async (name: string, email: string, password: string) => {
    const res = await apiFetch(`${API_BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password })
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.error?.message || 'Registration failed');
    }
    return res.json();
  },

  login: async (email: string, password: string) => {
    const res = await apiFetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.error?.message || 'Login failed');
    }
    return res.json();
  },

  logout: async () => {
    try {
      await apiFetch(`${API_BASE_URL}/auth/logout`, { method: 'POST' });
    } catch {
      // Ignore network errors while clearing session client-side
    }
  },

  forgotPassword: async (email: string): Promise<{ success: boolean; message: string }> => {
    const res = await apiFetch(`${API_BASE_URL}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error?.message || 'Unable to send reset link');
    }
    return body;
  },

  resetPassword: async (token: string, password: string): Promise<{ success: boolean; message: string }> => {
    const res = await apiFetch(`${API_BASE_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error?.message || 'Failed to reset password');
    }
    return body;
  },

  verifyEmail: async (token: string): Promise<{ success: boolean; message: string }> => {
    const res = await apiFetch(`${API_BASE_URL}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error?.message || 'Failed to verify email');
    }
    return body;
  },

  resendVerification: async (): Promise<{ success: boolean; alreadyVerified?: boolean; message: string }> => {
    const res = await apiFetch(`${API_BASE_URL}/auth/resend-verification`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error?.message || 'Failed to resend verification email');
    }
    return body;
  },

  getSessionUser: async (): Promise<User | null> => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/auth/me`);
      if (!res.ok) return null;
      const body = await res.json().catch(() => null);
      return body?.user ?? null;
    } catch {
      return null;
    }
  },

  getDatasets: async (): Promise<Dataset[]> => {
    const res = await apiFetch(`${API_BASE_URL}/datasets`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      const errorText = await res.text();
      if (res.status !== 401) {
        console.error('Failed to fetch datasets:', res.status, errorText);
      }
      throw new ApiError(res.status === 401 ? 'Unauthorized' : 'Failed to fetch datasets', res.status);
    }
    return res.json();
  },

  uploadCSVPreview: async (csvData: string) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders()
      },
      body: JSON.stringify({ csvData })
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.error?.message || 'CSV upload failed');
    }
    return res.json();
  },

  uploadCSVFile: async (file: File, options?: { name?: string; currency?: string; generateReport?: boolean }) => {
    const formData = new FormData();
    formData.append('file', file);
    if (options?.name) formData.append('name', options.name);
    if (options?.currency) formData.append('currency', options.currency);
    if (options?.generateReport) formData.append('generateReport', 'true');

    const res = await apiFetch(`${API_BASE_URL}/datasets/upload-file`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: formData
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error?.message || 'CSV upload failed');
    }
    return res.json();
  },

  getDatasetSchema: async (datasetId: string, sampleLimit = 15) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/${datasetId}/schema?sampleLimit=${sampleLimit}`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error?.message || 'Failed to load schema');
    }
    return res.json();
  },

  updateDatasetSchema: async (datasetId: string, overrides: Record<string, EditableColumnDataType>) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/${datasetId}/schema`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders()
      },
      body: JSON.stringify({ overrides })
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error?.message || 'Failed to update schema');
    }
    return res.json();
  },

  createFormula: async (datasetId: string, data: { name: string; expression: string; description?: string }) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/${datasetId}/formulas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error?.message || 'Invalid formula');
    return body;
  },

  updateFormula: async (datasetId: string, formulaId: string, data: { name: string; expression: string; description?: string }) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/${datasetId}/formulas/${formulaId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error?.message || 'Failed to update formula');
    return body;
  },

  deleteFormula: async (datasetId: string, formulaId: string) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/${datasetId}/formulas/${formulaId}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error?.message || 'Failed to delete formula');
    return body;
  },

  previewFormulas: async (datasetId: string, formulas?: FormulaMetric[], sampleLimit = 5) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/${datasetId}/formulas/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ formulas, sampleLimit })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        (body.issues as Array<{ message: string }> | undefined)?.map((i) => i.message).join('; ') ||
        body.error?.message ||
        'Preview failed';
      throw new Error(msg);
    }
    return body;
  },

  createDataset: async (name: string, currency: string, csvData: string, columnMapping?: Record<string, string>, sourceFileName?: string) => {
    const res = await apiFetch(`${API_BASE_URL}/datasets/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders()
      },
      body: JSON.stringify({ name, currency, csvData, columnMapping, sourceFileName })
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.error?.message || 'Dataset creation failed');
    }
    return res.json();
  },

  createReport: async (data: { reportType: string; fromDate?: string; toDate?: string; datasetId: string; templateId?: string; layoutConfig?: ReportLayoutConfig; config?: ReportConfig }, idempotencyKey?: string) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...getAuthHeaders()
    };
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    const res = await apiFetch(`${API_BASE_URL}/reports`, {
      method: 'POST',
      headers,
      body: JSON.stringify(data)
    });

    if (!res.ok) throw new Error('Failed to create report');
    return res.json();
  },

  getReports: async (paramsObj: {
    page?: number;
    limit?: number;
    type?: string;
    status?: string;
    search?: string;
    sort?: string;
    fromDate?: string;
    toDate?: string;
  } | number = 1, limitArg = 10, typeArg?: string, statusArg?: string) => {
    let params: URLSearchParams;
    if (typeof paramsObj === 'object') {
      params = new URLSearchParams();
      if (paramsObj.page) params.append('page', paramsObj.page.toString());
      if (paramsObj.limit) params.append('limit', paramsObj.limit.toString());
      if (paramsObj.type && paramsObj.type !== 'ALL') params.append('type', paramsObj.type);
      if (paramsObj.status && paramsObj.status !== 'ALL') params.append('status', paramsObj.status);
      if (paramsObj.search) params.append('search', paramsObj.search);
      if (paramsObj.sort) params.append('sort', paramsObj.sort);
      if (paramsObj.fromDate) params.append('fromDate', paramsObj.fromDate);
      if (paramsObj.toDate) params.append('toDate', paramsObj.toDate);
    } else {
      params = new URLSearchParams({ page: paramsObj.toString(), limit: limitArg.toString() });
      if (typeArg && typeArg !== 'ALL') params.append('type', typeArg);
      if (statusArg && statusArg !== 'ALL') params.append('status', statusArg);
    }

    const res = await apiFetch(`${API_BASE_URL}/reports?${params.toString()}`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      const errorText = await res.text();
      if (res.status !== 401) {
        console.error('Failed to fetch reports:', res.status, errorText);
      }
      throw new ApiError(res.status === 401 ? 'Unauthorized' : 'Failed to fetch reports', res.status);
    }
    return res.json();
  },

  deleteReport: async (id: string) => {
    const res = await apiFetch(`${API_BASE_URL}/reports/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error?.message || 'Failed to delete report');
    }
    return res.json();
  },

  getReport: async (id: string): Promise<ReportJob> => {
    const res = await apiFetch(`${API_BASE_URL}/reports/${id}`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) throw new Error('Failed to fetch report status');
    return res.json();
  },

  retryReport: async (id: string) => {
    const res = await apiFetch(`${API_BASE_URL}/reports/${id}/retry`, {
      method: 'POST',
      headers: getAuthHeaders()
    });
    if (!res.ok) throw new Error('Failed to retry report');
    return res.json();
  },

  getReportPreview: async (type: string, fromDate: string, toDate: string, datasetId: string) => {
    const params = new URLSearchParams({ type, fromDate, toDate, datasetId });
    const res = await apiFetch(`${API_BASE_URL}/reports/preview?${params.toString()}`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error?.message || 'Failed to fetch report preview');
    }
    return res.json();
  },

  getDownloadUrl: (id: string) => `${API_BASE_URL}/reports/${id}/download`,

  downloadReport: async (id: string, fileName?: string) => {
    const res = await apiFetch(`${API_BASE_URL}/reports/${id}/download`, {
      headers: getAuthHeaders()
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw new Error(error.error?.message || 'Failed to download report');
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || `report-${id}.pdf`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },

  // --- Custom Report Builder APIs ---
  getTemplates: async (): Promise<ReportTemplate[]> => {
    const res = await apiFetch(`${API_BASE_URL}/templates`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error('Failed to load templates');
    return res.json();
  },

  createTemplate: async (data: { name: string; description?: string; layoutConfig: ReportLayoutConfig; isDefault?: boolean }): Promise<ReportTemplate> => {
    const res = await apiFetch(`${API_BASE_URL}/templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error?.message || 'Failed to save template');
    return body;
  },

  deleteTemplate: async (id: string) => {
    const res = await apiFetch(`${API_BASE_URL}/templates/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (!res.ok) throw new Error('Failed to delete template');
    return res.json();
  },

  getLogos: async (): Promise<BrandLogoAsset[]> => {
    const res = await apiFetch(`${API_BASE_URL}/branding/logos`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error('Failed to load logos');
    return res.json();
  },

  uploadLogo: async (file: File): Promise<BrandLogoAsset> => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await apiFetch(`${API_BASE_URL}/branding/logo`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: formData
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error?.message || 'Failed to upload logo');
    return body;
  },

  deleteLogo: async (id: string) => {
    const res = await apiFetch(`${API_BASE_URL}/branding/logo/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (!res.ok) throw new Error('Failed to delete logo');
    return res.json();
  },

  fetchLogoBlobUrl: async (id: string): Promise<string | null> => {
    const res = await apiFetch(`${API_BASE_URL}/branding/logo/${id}`, { headers: getAuthHeaders() });
    if (!res.ok) return null;
    const blob = await res.blob();
    return window.URL.createObjectURL(blob);
  },

  getBuilderPreview: async (datasetId: string, templateId?: string, range?: { fromDate: string; toDate: string }): Promise<BuilderPreviewData> => {
    const params = new URLSearchParams({ datasetId });
    if (templateId) params.append('templateId', templateId);
    if (range) {
      params.append('fromDate', range.fromDate);
      params.append('toDate', range.toDate);
    }
    const res = await apiFetch(`${API_BASE_URL}/reports/preview?${params.toString()}`, {
      headers: getAuthHeaders()
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error?.message || 'Failed to load builder preview');
    return body;
  }
};
