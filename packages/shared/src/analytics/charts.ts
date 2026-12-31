import { DatasetAnalytics, HistogramBin, FrequencyEntry, TimeBucket, ScatterPoint } from './engine';

export type ChartSpec =
  | {
      type: 'completeness';
      title: string;
      percent: number;
      missingValues: number;
      totalCells: number;
    }
  | {
      type: 'histogram';
      title: string;
      columnName: string;
      bins: HistogramBin[];
    }
  | {
      type: 'bar';
      title: string;
      columnName: string;
      entries: FrequencyEntry[];
    }
  | {
      type: 'line';
      title: string;
      columnName: string;
      granularity: 'day' | 'month' | 'year';
      points: TimeBucket[];
    }
  | {
      type: 'scatter';
      title: string;
      xLabel: string;
      yLabel: string;
      points: ScatterPoint[];
    };

export const DEFAULT_MAX_CHARTS = 6;

/**
 * Selects meaningful visualizations strictly from actual aggregated dataset statistics.
 * Never invents charts for empty, constant, or overly high-cardinality columns.
 */
export function buildChartSpecs(
  analytics: DatasetAnalytics,
  maxCharts = DEFAULT_MAX_CHARTS
): ChartSpec[] {
  const charts: ChartSpec[] = [];
  const totalCells = analytics.dataset.totalRecords * analytics.dataset.totalColumns;

  // 1. Data completeness bar (only when there are records & columns)
  if (totalCells > 0 && charts.length < maxCharts) {
    charts.push({
      type: 'completeness',
      title: 'Dataset Completeness',
      percent: analytics.dataset.completenessPercent,
      missingValues: analytics.dataset.totalMissingValues,
      totalCells,
    });
  }

  // 2. Numeric distribution histograms (up to 2)
  const histogramCandidates = analytics.numeric.filter((n) => n.histogram.length >= 2);
  for (const num of histogramCandidates.slice(0, 2)) {
    if (charts.length >= maxCharts) break;
    charts.push({
      type: 'histogram',
      title: `Distribution: ${num.columnName}`,
      columnName: num.columnName,
      bins: num.histogram,
    });
  }

  // 3. Categorical / Boolean horizontal bar charts (up to 2, skipping high-cardinality)
  const barCandidates = analytics.categorical.filter(
    (c) => !c.isHighCardinality && c.uniqueCount >= 2 && c.topValues.length >= 2
  );
  for (const cat of barCandidates.slice(0, 2)) {
    if (charts.length >= maxCharts) break;
    charts.push({
      type: 'bar',
      title: `Top Values: ${cat.columnName}`,
      columnName: cat.columnName,
      entries: cat.topValues.slice(0, 7),
    });
  }

  // 4. Time-series line chart (first Date/DateTime column with >= 2 buckets)
  const timeCandidate = analytics.dates.find(
    (d) => d.granularity !== 'none' && d.buckets.length >= 2
  );
  if (timeCandidate && charts.length < maxCharts) {
    charts.push({
      type: 'line',
      title: `Records Over Time: ${timeCandidate.columnName} (${timeCandidate.granularity})`,
      columnName: timeCandidate.columnName,
      granularity: timeCandidate.granularity as 'day' | 'month' | 'year',
      points: timeCandidate.buckets,
    });
  }

  // 5. Scatter plot when two numeric columns have >= 3 paired points
  if (analytics.scatterCandidate && charts.length < maxCharts) {
    charts.push({
      type: 'scatter',
      title: `${analytics.scatterCandidate.xColumnName} vs ${analytics.scatterCandidate.yColumnName}`,
      xLabel: analytics.scatterCandidate.xColumnName,
      yLabel: analytics.scatterCandidate.yColumnName,
      points: analytics.scatterCandidate.points,
    });
  }

  return charts;
}
