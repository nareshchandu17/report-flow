import { parseCsvFile } from '../csv/parser';

export type ColumnDataType =
  | 'String'
  | 'Integer'
  | 'Decimal'
  | 'Boolean'
  | 'Date'
  | 'DateTime'
  | 'Unknown';

export type EditableColumnDataType = Exclude<ColumnDataType, 'Unknown'>;

export const EDITABLE_COLUMN_TYPES: EditableColumnDataType[] = [
  'String',
  'Integer',
  'Decimal',
  'Boolean',
  'Date',
  'DateTime',
];

export type SchemaColumnStatus = 'DETECTED' | 'AMBIGUOUS' | 'EMPTY' | 'OVERRIDDEN';
export type DatasetSchemaStatus = 'DETECTED' | 'OVERRIDDEN';

export interface ColumnSchemaMetadata {
  id: string;
  headerKey: string;
  originalName: string;
  detectedType: ColumnDataType;
  selectedType: ColumnDataType;
  nonEmptyCount: number;
  missingCount: number;
  sampleValues: string[];
  confidence: number; // 0..1
  status: SchemaColumnStatus;
  sampledRowCount: number;
  typeIssueCount?: number;
  isCalculated?: boolean;
  formulaExpression?: string;
  formulaId?: string;
}

export interface DatasetSchemaMetadata {
  status: DatasetSchemaStatus;
  sampledRows: number;
  sampleLimit: number;
  detectedAt: string;
  updatedAt?: string;
  columns: ColumnSchemaMetadata[];
}

export interface TypeValidationFailure {
  rowNumber: number;
  columnId: string;
  columnName: string;
  expectedType: ColumnDataType;
  value: string;
  reason: string;
}

export interface TypeValidationSummary {
  totalChecked: number;
  failureCount: number;
  sampleFailures: TypeValidationFailure[];
  failuresByColumn: Record<string, number>;
}

const MISSING_TOKENS = new Set(['null', 'n/a', 'na', 'none', 'nil']);
const BOOLEAN_TRUE = new Set(['true', 'yes']);
const BOOLEAN_FALSE = new Set(['false', 'no']);

const INT_REGEX = /^[+-]?(0|[1-9][0-9]*)$/;
const DECIMAL_REGEX = /^[+-]?(0|[1-9][0-9]*)\.[0-9]+$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_YMD_REGEX = /^(\d{4})\/(\d{2})\/(\d{2})$/;
const NUMERIC_SLASH_DATE_REGEX = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;
const MONTH_NAME_DATE_REGEX = /^(?:([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})|(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4}))$/;
const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function isMissingValue(raw: string | undefined | null): boolean {
  if (raw === undefined || raw === null) return true;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;
  return MISSING_TOKENS.has(trimmed.toLowerCase());
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1000 || year > 9999) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function isValidTime(hour: number, minute: number, second = 0): boolean {
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
}

function isLeadingZeroNumericId(trimmed: string): boolean {
  return /^[+-]?0[0-9]+$/.test(trimmed);
}

function classifySingleValue(raw: string): ColumnDataType {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  // Boolean (explicit true/false/yes/no; numeric 0/1 stays Integer)
  if (BOOLEAN_TRUE.has(lower) || BOOLEAN_FALSE.has(lower)) {
    return 'Boolean';
  }

  // DateTime check before Date
  const dtMatch = ISO_DATETIME_REGEX.exec(trimmed);
  if (dtMatch) {
    const year = Number(dtMatch[1]);
    const month = Number(dtMatch[2]);
    const day = Number(dtMatch[3]);
    const hour = Number(dtMatch[4]);
    const minute = Number(dtMatch[5]);
    const second = dtMatch[6] ? Number(dtMatch[6]) : 0;
    if (isValidCalendarDate(year, month, day) && isValidTime(hour, minute, second)) {
      return 'DateTime';
    }
    return 'String';
  }

  // Unambiguous YYYY-MM-DD
  const isoDateMatch = ISO_DATE_REGEX.exec(trimmed);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    return isValidCalendarDate(year, month, day) ? 'Date' : 'String';
  }

  // Unambiguous YYYY/MM/DD
  const ymdMatch = SLASH_YMD_REGEX.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    return isValidCalendarDate(year, month, day) ? 'Date' : 'String';
  }

  // Named month dates (e.g., Jan 15, 2026 or 15 Jan 2026)
  const monthMatch = MONTH_NAME_DATE_REGEX.exec(trimmed);
  if (monthMatch) {
    const monthStr = (monthMatch[1] || monthMatch[5] || '').toLowerCase();
    const month = MONTH_MAP[monthStr];
    const day = Number(monthMatch[2] || monthMatch[4]);
    const year = Number(monthMatch[3] || monthMatch[6]);
    if (month && isValidCalendarDate(year, month, day)) {
      return 'Date';
    }
    return 'String';
  }

  // Ambiguous numeric dates like 03/04/2026 are deliberately treated as String
  const slashMatch = NUMERIC_SLASH_DATE_REGEX.exec(trimmed);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    // Only unambiguous when one part is > 12 (e.g., 25/04/2026 or 04/25/2026)
    if (a > 12 && b <= 12 && isValidCalendarDate(year, b, a)) {
      return 'Date';
    }
    if (b > 12 && a <= 12 && isValidCalendarDate(year, a, b)) {
      return 'Date';
    }
    return 'String';
  }

  // Numeric-looking identifiers with leading zeros (e.g., 001234) stay String
  if (isLeadingZeroNumericId(trimmed)) {
    return 'String';
  }

  // Integer (guard against >15-digit numeric IDs / credit cards / long hashes)
  if (INT_REGEX.test(trimmed)) {
    const digitsOnly = trimmed.replace(/^[+-]/, '');
    if (digitsOnly.length > 15) {
      return 'String';
    }
    return 'Integer';
  }

  // Decimal
  if (DECIMAL_REGEX.test(trimmed)) {
    const digitsOnly = trimmed.replace(/^[+-]/, '').replace('.', '');
    if (digitsOnly.length > 15) {
      return 'String';
    }
    return 'Decimal';
  }

  return 'String';
}

export function validateValueForType(
  raw: string,
  targetType: ColumnDataType
): { valid: boolean; reason?: string } {
  if (isMissingValue(raw)) return { valid: true };
  if (targetType === 'String' || targetType === 'Unknown') return { valid: true };

  const trimmed = raw.trim();
  const detected = classifySingleValue(trimmed);

  switch (targetType) {
    case 'Integer':
      if (INT_REGEX.test(trimmed)) {
        const digitsOnly = trimmed.replace(/^[+-]/, '');
        if (digitsOnly.length > 15) {
          return { valid: false, reason: 'Exceeds safe integer digit length (15)' };
        }
        return { valid: true };
      }
      return { valid: false, reason: `Expected Integer, got "${trimmed.slice(0, 40)}"` };

    case 'Decimal':
      if (INT_REGEX.test(trimmed) || DECIMAL_REGEX.test(trimmed)) {
        const digitsOnly = trimmed.replace(/^[+-]/, '').replace('.', '');
        if (digitsOnly.length > 15) {
          return { valid: false, reason: 'Exceeds safe decimal digit length (15)' };
        }
        return { valid: true };
      }
      return { valid: false, reason: `Expected Decimal, got "${trimmed.slice(0, 40)}"` };

    case 'Boolean':
      if (detected === 'Boolean') return { valid: true };
      return { valid: false, reason: `Expected Boolean (true/false/yes/no), got "${trimmed.slice(0, 40)}"` };

    case 'Date':
      if (detected === 'Date') return { valid: true };
      return { valid: false, reason: `Expected unambiguous Date (e.g. YYYY-MM-DD), got "${trimmed.slice(0, 40)}"` };

    case 'DateTime':
      if (detected === 'DateTime') return { valid: true };
      return { valid: false, reason: `Expected DateTime (e.g. YYYY-MM-DDTHH:mm:ssZ), got "${trimmed.slice(0, 40)}"` };

    default:
      return { valid: true };
  }
}

interface ColumnAccumulator {
  id: string;
  headerKey: string;
  originalName: string;
  nonEmptyCount: number;
  missingCount: number;
  sampleValues: string[];
  sampleSet: Set<string>;
  typeCounts: Record<ColumnDataType, number>;
}

function makeColumnId(index: number, headerKey: string): string {
  const safe = headerKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return `col_${index}${safe ? `_${safe}` : ''}`;
}

export class SchemaInferenceAccumulator {
  private readonly sampleLimit: number;
  private readonly maxSampleValues: number;
  private readonly columns: ColumnAccumulator[];
  private sampledRows = 0;

  constructor(
    headers: string[],
    originalHeaders: string[] = headers,
    options?: { sampleLimit?: number; maxSampleValues?: number }
  ) {
    this.sampleLimit = options?.sampleLimit ?? 5000;
    this.maxSampleValues = options?.maxSampleValues ?? 5;

    this.columns = headers.map((headerKey, idx) => ({
      id: makeColumnId(idx, headerKey),
      headerKey,
      originalName: originalHeaders[idx] ?? headerKey,
      nonEmptyCount: 0,
      missingCount: 0,
      sampleValues: [],
      sampleSet: new Set<string>(),
      typeCounts: {
        String: 0,
        Integer: 0,
        Decimal: 0,
        Boolean: 0,
        Date: 0,
        DateTime: 0,
        Unknown: 0,
      },
    }));
  }

  public addRow(row: Record<string, string>): void {
    if (this.sampledRows >= this.sampleLimit) return;
    this.sampledRows++;

    for (const col of this.columns) {
      const val = row[col.headerKey];
      if (isMissingValue(val)) {
        col.missingCount++;
        continue;
      }

      const trimmed = val.trim();
      col.nonEmptyCount++;

      if (col.sampleValues.length < this.maxSampleValues && !col.sampleSet.has(trimmed)) {
        col.sampleSet.add(trimmed);
        col.sampleValues.push(trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed);
      }

      const classified = classifySingleValue(trimmed);
      col.typeCounts[classified]++;
    }
  }

  public buildMetadata(): DatasetSchemaMetadata {
    const columns: ColumnSchemaMetadata[] = this.columns.map((col) => {
      if (col.nonEmptyCount === 0) {
        return {
          id: col.id,
          headerKey: col.headerKey,
          originalName: col.originalName,
          detectedType: 'Unknown',
          selectedType: 'Unknown',
          nonEmptyCount: 0,
          missingCount: col.missingCount,
          sampleValues: [],
          confidence: 0,
          status: 'EMPTY',
          sampledRowCount: this.sampledRows,
        };
      }

      const tc = col.typeCounts;
      const total = col.nonEmptyCount;

      const activeTypes = (
        ['Integer', 'Decimal', 'Boolean', 'Date', 'DateTime', 'String'] as ColumnDataType[]
      ).filter((t) => tc[t] > 0);

      let detectedType: ColumnDataType = 'String';
      let confidence = 1;
      let status: SchemaColumnStatus = 'DETECTED';

      if (activeTypes.length === 1) {
        detectedType = activeTypes[0];
        confidence = 1;
        status = 'DETECTED';
      } else if (
        activeTypes.length === 2 &&
        activeTypes.includes('Integer') &&
        activeTypes.includes('Decimal')
      ) {
        // Integers are strictly compatible with Decimal
        detectedType = 'Decimal';
        confidence = 1;
        status = 'DETECTED';
      } else {
        // Mixed incompatible types: classify conservatively as String / AMBIGUOUS
        detectedType = 'String';
        const dominantCount = Math.max(...activeTypes.map((t) => tc[t]));
        confidence = Number((dominantCount / total).toFixed(2));
        status = 'AMBIGUOUS';
      }

      return {
        id: col.id,
        headerKey: col.headerKey,
        originalName: col.originalName,
        detectedType,
        selectedType: detectedType,
        nonEmptyCount: col.nonEmptyCount,
        missingCount: col.missingCount,
        sampleValues: col.sampleValues,
        confidence,
        status,
        sampledRowCount: this.sampledRows,
      };
    });

    return {
      status: 'DETECTED',
      sampledRows: this.sampledRows,
      sampleLimit: this.sampleLimit,
      detectedAt: new Date().toISOString(),
      columns,
    };
  }
}

export async function inferSchemaFromCsvFile(
  filePath: string,
  options?: {
    previewLimit?: number;
    sampleLimit?: number;
    maxRows?: number;
    maxColumns?: number;
  }
): Promise<{
  parseSummary: Awaited<ReturnType<typeof parseCsvFile>>;
  schema: DatasetSchemaMetadata;
}> {
  const sampleLimit = options?.sampleLimit ?? 5000;
  const previewLimit = options?.previewLimit ?? 15;

  let accumulator: SchemaInferenceAccumulator | null = null;
  let headersSnapshot: string[] | null = null;

  const parseSummary = await parseCsvFile(filePath, {
    previewLimit,
    maxRows: options?.maxRows,
    maxColumns: options?.maxColumns,
    onRow: (row) => {
      if (!accumulator) {
        headersSnapshot = Object.keys(row);
        accumulator = new SchemaInferenceAccumulator(headersSnapshot, headersSnapshot, {
          sampleLimit,
        });
      }
      accumulator.addRow(row);
    },
  });

  if (!accumulator) {
    accumulator = new SchemaInferenceAccumulator(
      parseSummary.headers,
      parseSummary.originalHeaders,
      { sampleLimit }
    );
  } else {
    // Ensure originalHeaders are preserved faithfully from the parsed header line
    const built = (accumulator as SchemaInferenceAccumulator).buildMetadata();
    built.columns.forEach((col, i) => {
      if (parseSummary.originalHeaders[i] !== undefined) {
        col.originalName = parseSummary.originalHeaders[i];
      }
      if (parseSummary.headers[i] !== undefined) {
        col.headerKey = parseSummary.headers[i];
      }
    });
    return { parseSummary, schema: built };
  }

  return {
    parseSummary,
    schema: accumulator.buildMetadata(),
  };
}

export interface SchemaOverrideValidationResult {
  valid: boolean;
  errors: string[];
  warnings: Array<{
    columnId: string;
    columnName: string;
    selectedType: EditableColumnDataType;
    incompatibleSampleCount: number;
    message: string;
  }>;
  updatedSchema: DatasetSchemaMetadata;
}

export function applyAndValidateSchemaOverrides(
  currentSchema: DatasetSchemaMetadata,
  overrides: Record<string, string>
): SchemaOverrideValidationResult {
  const errors: string[] = [];
  const warnings: SchemaOverrideValidationResult['warnings'] = [];
  const validTypeSet = new Set<string>(EDITABLE_COLUMN_TYPES);

  const columnMap = new Map(currentSchema.columns.map((c) => [c.id, c]));

  for (const [colId, targetType] of Object.entries(overrides)) {
    if (!columnMap.has(colId)) {
      errors.push(`Unknown column identifier: "${colId}"`);
      continue;
    }
    if (!validTypeSet.has(targetType)) {
      errors.push(
        `Invalid data type "${targetType}" for column "${columnMap.get(colId)!.originalName}". Allowed: ${EDITABLE_COLUMN_TYPES.join(', ')}`
      );
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, updatedSchema: currentSchema };
  }

  const updatedColumns: ColumnSchemaMetadata[] = currentSchema.columns.map((col) => {
    const requested = overrides[col.id] as EditableColumnDataType | undefined;
    if (!requested) return col;

    let incompatibleSampleCount = 0;
    for (const sample of col.sampleValues) {
      const check = validateValueForType(sample, requested);
      if (!check.valid) incompatibleSampleCount++;
    }

    if (incompatibleSampleCount > 0) {
      warnings.push({
        columnId: col.id,
        columnName: col.originalName,
        selectedType: requested,
        incompatibleSampleCount,
        message: `${incompatibleSampleCount} sample value(s) in "${col.originalName}" are incompatible with ${requested}`,
      });
    }

    const isOverride = requested !== col.detectedType;
    return {
      ...col,
      selectedType: requested,
      status: isOverride ? 'OVERRIDDEN' : col.nonEmptyCount === 0 ? 'EMPTY' : col.status === 'OVERRIDDEN' ? 'DETECTED' : col.status,
      typeIssueCount: incompatibleSampleCount,
    };
  });

  const hasAnyOverride = updatedColumns.some((c) => c.selectedType !== c.detectedType);

  return {
    valid: true,
    errors: [],
    warnings,
    updatedSchema: {
      ...currentSchema,
      status: hasAnyOverride ? 'OVERRIDDEN' : 'DETECTED',
      updatedAt: new Date().toISOString(),
      columns: updatedColumns,
    },
  };
}
