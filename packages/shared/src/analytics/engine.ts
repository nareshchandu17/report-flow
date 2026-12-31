import {
  ColumnDataType,
  ColumnSchemaMetadata,
  DatasetSchemaMetadata,
  isMissingValue,
  validateValueForType,
} from '../schema/inference';
import { createHash } from 'crypto';

export interface DatasetLevelStats {
  totalRecords: number;
  totalColumns: number;
  processedRecords: number;
  invalidRecords: number;
  totalMissingValues: number;
  duplicateRecords: number;
  duplicateTrackingCapped: boolean;
  completenessPercent: number; // 0..100
}

export interface HistogramBin {
  label: string;
  start: number;
  end: number;
  count: number;
}

export interface NumericColumnStats {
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
  histogram: HistogramBin[];
}

export interface FrequencyEntry {
  value: string;
  count: number;
  percent: number;
}

export interface CategoricalColumnStats {
  columnId: string;
  headerKey: string;
  columnName: string;
  dataType: 'String' | 'Boolean';
  count: number;
  missingCount: number;
  invalidCount: number;
  uniqueCount: number;
  cardinalityCapped: boolean;
  isHighCardinality: boolean;
  topValues: FrequencyEntry[];
}

export interface TimeBucket {
  label: string;
  count: number;
}

export interface DateColumnStats {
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
  buckets: TimeBucket[];
}

export interface ScatterPoint {
  x: number;
  y: number;
}

export interface ScatterPair {
  xColumnId: string;
  xColumnName: string;
  yColumnId: string;
  yColumnName: string;
  points: ScatterPoint[];
}

export interface DatasetAnalytics {
  dataset: DatasetLevelStats;
  numeric: NumericColumnStats[];
  categorical: CategoricalColumnStats[];
  dates: DateColumnStats[];
  scatterCandidate: ScatterPair | null;
}

export interface AnalyticsOptions {
  maxNumericSample?: number;
  maxUniqueTracked?: number;
  topValuesLimit?: number;
  maxDuplicateRowsTracked?: number;
  maxScatterPoints?: number;
  maxTimeBuckets?: number;
  selectedColumnIds?: string[];
}

function parseDateToTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  // Normalize YYYY/MM/DD to ISO-friendly YYYY-MM-DD
  const normalized = trimmed.replace(/^(\d{4})\/(\d{2})\/(\d{2})$/, '$1-$2-$3');
  const d = new Date(normalized);
  const t = d.getTime();
  return isNaN(t) ? null : t;
}

function formatDateIso(ts: number, isDateTime: boolean): string {
  const d = new Date(ts);
  if (isDateTime) {
    return d.toISOString().replace('.000Z', 'Z');
  }
  return d.toISOString().slice(0, 10);
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function formatShortNumber(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(1);
}

function buildHistogram(values: number[], min: number, max: number, binsCount = 6): HistogramBin[] {
  if (values.length < 3 || max <= min) return [];
  const step = (max - min) / binsCount;
  const bins: HistogramBin[] = Array.from({ length: binsCount }, (_, i) => {
    const start = min + i * step;
    const end = i === binsCount - 1 ? max : min + (i + 1) * step;
    return {
      label: `${formatShortNumber(start)}–${formatShortNumber(end)}`,
      start,
      end,
      count: 0,
    };
  });

  for (const v of values) {
    let idx = Math.floor((v - min) / step);
    if (idx >= binsCount) idx = binsCount - 1;
    if (idx < 0) idx = 0;
    bins[idx].count++;
  }
  return bins;
}

interface NumericAcc {
  col: ColumnSchemaMetadata;
  count: number;
  missing: number;
  invalid: number;
  min: number;
  max: number;
  sum: number;
  // Welford's online algorithm for mean & variance (exact, O(1) memory)
  mean: number;
  m2: number;
  // Bounded reservoir sample for median & histogram
  sample: number[];
}

interface CatAcc {
  col: ColumnSchemaMetadata;
  count: number;
  missing: number;
  invalid: number;
  frequencies: Map<string, number>;
  cardinalityCapped: boolean;
}

interface DateAcc {
  col: ColumnSchemaMetadata;
  count: number;
  missing: number;
  invalid: number;
  minTs: number;
  maxTs: number;
  dayCounts: Map<string, number>;
  monthCounts: Map<string, number>;
  yearCounts: Map<string, number>;
  bucketCapped: boolean;
}

/**
 * Streaming, schema-aware dataset analytics accumulator.
 * Processes rows incrementally in O(bounded) memory without loading entire CSVs.
 */
export class DatasetAnalyticsAccumulator {
  private readonly schema: DatasetSchemaMetadata;
  private readonly activeColumns: ColumnSchemaMetadata[];
  private readonly maxNumericSample: number;
  private readonly maxUniqueTracked: number;
  private readonly topValuesLimit: number;
  private readonly maxDuplicateRowsTracked: number;
  private readonly maxScatterPoints: number;
  private readonly maxTimeBuckets: number;

  private totalRecords = 0;
  private processedRecords = 0;
  private invalidRecords = 0;
  private totalMissingValues = 0;
  private duplicateRecords = 0;
  private duplicateTrackingCapped = false;
  private seenRowHashes = new Set<string>();

  private numericAccs: NumericAcc[] = [];
  private catAccs: CatAcc[] = [];
  private dateAccs: DateAcc[] = [];

  private scatterCols: [ColumnSchemaMetadata, ColumnSchemaMetadata] | null = null;
  private scatterPoints: ScatterPoint[] = [];

  constructor(schema: DatasetSchemaMetadata, options: AnalyticsOptions = {}) {
    this.schema = schema;
    this.maxNumericSample = options.maxNumericSample ?? 5000;
    this.maxUniqueTracked = options.maxUniqueTracked ?? 2000;
    this.topValuesLimit = options.topValuesLimit ?? 8;
    this.maxDuplicateRowsTracked = options.maxDuplicateRowsTracked ?? 50000;
    this.maxScatterPoints = options.maxScatterPoints ?? 120;
    this.maxTimeBuckets = options.maxTimeBuckets ?? 12;

    const selectedSet =
      options.selectedColumnIds && options.selectedColumnIds.length > 0
        ? new Set(options.selectedColumnIds)
        : null;

    this.activeColumns = selectedSet
      ? schema.columns.filter((c) => selectedSet.has(c.id))
      : schema.columns;

    for (const col of this.activeColumns) {
      const t: ColumnDataType = col.selectedType;
      if (t === 'Integer' || t === 'Decimal') {
        this.numericAccs.push({
          col,
          count: 0,
          missing: 0,
          invalid: 0,
          min: Infinity,
          max: -Infinity,
          sum: 0,
          mean: 0,
          m2: 0,
          sample: [],
        });
      } else if (t === 'String' || t === 'Boolean') {
        this.catAccs.push({
          col,
          count: 0,
          missing: 0,
          invalid: 0,
          frequencies: new Map(),
          cardinalityCapped: false,
        });
      } else if (t === 'Date' || t === 'DateTime') {
        this.dateAccs.push({
          col,
          count: 0,
          missing: 0,
          invalid: 0,
          minTs: Infinity,
          maxTs: -Infinity,
          dayCounts: new Map(),
          monthCounts: new Map(),
          yearCounts: new Map(),
          bucketCapped: false,
        });
      }
    }

    if (this.numericAccs.length >= 2) {
      this.scatterCols = [this.numericAccs[0].col, this.numericAccs[1].col];
    }
  }

  public addRow(row: Record<string, string>, isValidRow = true): void {
    this.totalRecords++;
    if (isValidRow) {
      this.processedRecords++;
    } else {
      this.invalidRecords++;
    }

    // Duplicate record tracking (bounded hash set)
    if (!this.duplicateTrackingCapped) {
      if (this.seenRowHashes.size < this.maxDuplicateRowsTracked) {
        const keyMaterial = this.activeColumns.map((c) => row[c.headerKey] ?? '').join('\x1f');
        const hash = createHash('sha1').update(keyMaterial).digest('base64');
        if (this.seenRowHashes.has(hash)) {
          this.duplicateRecords++;
        } else {
          this.seenRowHashes.add(hash);
        }
      } else {
        this.duplicateTrackingCapped = true;
      }
    }

    // Missing count for Unknown/empty columns too
    for (const col of this.activeColumns) {
      if (col.selectedType === 'Unknown') {
        if (isMissingValue(row[col.headerKey])) {
          this.totalMissingValues++;
        }
      }
    }

    // Numeric accumulators
    for (const acc of this.numericAccs) {
      const raw = row[acc.col.headerKey];
      if (isMissingValue(raw)) {
        acc.missing++;
        this.totalMissingValues++;
        continue;
      }
      const check = validateValueForType(raw, acc.col.selectedType);
      if (!check.valid) {
        acc.invalid++;
        continue;
      }
      const num = Number(raw.trim());
      if (!Number.isFinite(num)) {
        acc.invalid++;
        continue;
      }
      acc.count++;
      acc.sum += num;
      if (num < acc.min) acc.min = num;
      if (num > acc.max) acc.max = num;

      // Welford update
      const delta = num - acc.mean;
      acc.mean += delta / acc.count;
      const delta2 = num - acc.mean;
      acc.m2 += delta * delta2;

      // Bounded reservoir sampling (Algorithm R)
      if (acc.sample.length < this.maxNumericSample) {
        acc.sample.push(num);
      } else {
        const j = Math.floor(Math.random() * acc.count);
        if (j < this.maxNumericSample) {
          acc.sample[j] = num;
        }
      }
    }

    // Categorical & Boolean accumulators
    for (const acc of this.catAccs) {
      const raw = row[acc.col.headerKey];
      if (isMissingValue(raw)) {
        acc.missing++;
        this.totalMissingValues++;
        continue;
      }
      const trimmed = raw.trim();
      if (acc.col.selectedType === 'Boolean') {
        const check = validateValueForType(trimmed, 'Boolean');
        if (!check.valid) {
          acc.invalid++;
          continue;
        }
      }
      acc.count++;
      const normalized = acc.col.selectedType === 'Boolean' ? trimmed.toLowerCase() : trimmed;
      if (acc.frequencies.has(normalized)) {
        acc.frequencies.set(normalized, (acc.frequencies.get(normalized) || 0) + 1);
      } else if (acc.frequencies.size < this.maxUniqueTracked) {
        acc.frequencies.set(normalized, 1);
      } else {
        acc.cardinalityCapped = true;
      }
    }

    // Date & DateTime accumulators
    for (const acc of this.dateAccs) {
      const raw = row[acc.col.headerKey];
      if (isMissingValue(raw)) {
        acc.missing++;
        this.totalMissingValues++;
        continue;
      }
      const check = validateValueForType(raw, acc.col.selectedType);
      if (!check.valid) {
        acc.invalid++;
        continue;
      }
      const ts = parseDateToTimestamp(raw);
      if (ts === null) {
        acc.invalid++;
        continue;
      }
      acc.count++;
      if (ts < acc.minTs) acc.minTs = ts;
      if (ts > acc.maxTs) acc.maxTs = ts;

      if (!acc.bucketCapped && acc.dayCounts.size < 2000) {
        const iso = new Date(ts).toISOString();
        const dayKey = iso.slice(0, 10);
        const monthKey = iso.slice(0, 7);
        const yearKey = iso.slice(0, 4);
        acc.dayCounts.set(dayKey, (acc.dayCounts.get(dayKey) || 0) + 1);
        acc.monthCounts.set(monthKey, (acc.monthCounts.get(monthKey) || 0) + 1);
        acc.yearCounts.set(yearKey, (acc.yearCounts.get(yearKey) || 0) + 1);
      } else {
        acc.bucketCapped = true;
      }
    }

    // Scatter points for first two numeric columns (bounded)
    if (this.scatterCols && this.scatterPoints.length < this.maxScatterPoints) {
      const [colX, colY] = this.scatterCols;
      const rx = row[colX.headerKey];
      const ry = row[colY.headerKey];
      if (
        !isMissingValue(rx) &&
        !isMissingValue(ry) &&
        validateValueForType(rx, colX.selectedType).valid &&
        validateValueForType(ry, colY.selectedType).valid
      ) {
        const vx = Number(rx.trim());
        const vy = Number(ry.trim());
        if (Number.isFinite(vx) && Number.isFinite(vy)) {
          this.scatterPoints.push({ x: vx, y: vy });
        }
      }
    }
  }

  public buildAnalytics(): DatasetAnalytics {
    const totalCols = this.activeColumns.length;
    const totalCells = this.totalRecords * totalCols;
    const completenessPercent =
      totalCells > 0
        ? Number((((totalCells - this.totalMissingValues) / totalCells) * 100).toFixed(1))
        : 0;

    const numeric: NumericColumnStats[] = this.numericAccs.map((acc) => {
      const hasValues = acc.count > 0;
      const variance = acc.count > 1 ? acc.m2 / (acc.count - 1) : 0;
      const stdDev = acc.count > 1 ? Math.sqrt(Math.max(0, variance)) : hasValues ? 0 : null;
      return {
        columnId: acc.col.id,
        headerKey: acc.col.headerKey,
        columnName: acc.col.originalName,
        dataType: acc.col.selectedType as 'Integer' | 'Decimal',
        count: acc.count,
        missingCount: acc.missing,
        invalidCount: acc.invalid,
        min: hasValues ? acc.min : null,
        max: hasValues ? acc.max : null,
        sum: hasValues ? Number(acc.sum.toFixed(4)) : null,
        mean: hasValues ? Number(acc.mean.toFixed(4)) : null,
        median: hasValues ? computeMedian(acc.sample) : null,
        stdDev: stdDev !== null ? Number(stdDev.toFixed(4)) : null,
        histogram: hasValues ? buildHistogram(acc.sample, acc.min, acc.max) : [],
      };
    });

    const categorical: CategoricalColumnStats[] = this.catAccs.map((acc) => {
      const uniqueCount = acc.frequencies.size;
      // High cardinality heuristic: mostly unique values (likely IDs or free text)
      const isHighCardinality =
        acc.col.selectedType !== 'Boolean' &&
        (acc.cardinalityCapped ||
          (acc.count >= 10 && uniqueCount / acc.count > 0.85) ||
          uniqueCount > 30);

      const sorted = Array.from(acc.frequencies.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, this.topValuesLimit);

      const topValues: FrequencyEntry[] = sorted.map(([value, count]) => ({
        value,
        count,
        percent: acc.count > 0 ? Number(((count / acc.count) * 100).toFixed(1)) : 0,
      }));

      return {
        columnId: acc.col.id,
        headerKey: acc.col.headerKey,
        columnName: acc.col.originalName,
        dataType: acc.col.selectedType as 'String' | 'Boolean',
        count: acc.count,
        missingCount: acc.missing,
        invalidCount: acc.invalid,
        uniqueCount,
        cardinalityCapped: acc.cardinalityCapped,
        isHighCardinality,
        topValues,
      };
    });

    const dates: DateColumnStats[] = this.dateAccs.map((acc) => {
      if (acc.count === 0) {
        return {
          columnId: acc.col.id,
          headerKey: acc.col.headerKey,
          columnName: acc.col.originalName,
          dataType: acc.col.selectedType as 'Date' | 'DateTime',
          count: 0,
          missingCount: acc.missing,
          invalidCount: acc.invalid,
          earliest: null,
          latest: null,
          rangeDays: null,
          granularity: 'none',
          buckets: [],
        };
      }

      const rangeDays = Math.max(0, Math.round((acc.maxTs - acc.minTs) / (1000 * 60 * 60 * 24)));
      let granularity: 'day' | 'month' | 'year' | 'none' = 'day';
      let bucketMap: Map<string, number> = acc.dayCounts;

      if (acc.dayCounts.size > this.maxTimeBuckets) {
        if (acc.monthCounts.size <= this.maxTimeBuckets) {
          granularity = 'month';
          bucketMap = acc.monthCounts;
        } else {
          granularity = 'year';
          bucketMap = acc.yearCounts;
        }
      }

      const buckets: TimeBucket[] = Array.from(bucketMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-this.maxTimeBuckets)
        .map(([label, count]) => ({ label, count }));

      const isDateTime = acc.col.selectedType === 'DateTime';
      return {
        columnId: acc.col.id,
        headerKey: acc.col.headerKey,
        columnName: acc.col.originalName,
        dataType: acc.col.selectedType as 'Date' | 'DateTime',
        count: acc.count,
        missingCount: acc.missing,
        invalidCount: acc.invalid,
        earliest: formatDateIso(acc.minTs, isDateTime),
        latest: formatDateIso(acc.maxTs, isDateTime),
        rangeDays,
        granularity: buckets.length >= 2 ? granularity : 'none',
        buckets,
      };
    });

    const scatterCandidate: ScatterPair | null =
      this.scatterCols && this.scatterPoints.length >= 3
        ? {
            xColumnId: this.scatterCols[0].id,
            xColumnName: this.scatterCols[0].originalName,
            yColumnId: this.scatterCols[1].id,
            yColumnName: this.scatterCols[1].originalName,
            points: this.scatterPoints,
          }
        : null;

    return {
      dataset: {
        totalRecords: this.totalRecords,
        totalColumns: totalCols,
        processedRecords: this.processedRecords,
        invalidRecords: this.invalidRecords,
        totalMissingValues: this.totalMissingValues,
        duplicateRecords: this.duplicateRecords,
        duplicateTrackingCapped: this.duplicateTrackingCapped,
        completenessPercent,
      },
      numeric,
      categorical,
      dates,
      scatterCandidate,
    };
  }
}
