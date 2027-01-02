"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  CalendarDays,
  ChevronDown,
  Database,
  Layers3,
  Loader2,
  Upload,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, ApiError, Dataset, ReportAnalyticsData } from "@/lib/api";
import styles from "../dashboard.module.css";

type Range = { fromDate: string; toDate: string } | undefined;

// Strict monochrome + Blueprint Cobalt chart series (zero orange/green/red/violet)
const CHART_COLORS = ["#0047FF", "#0A0A0C", "#5C5C60", "#8A8A8E", "#B4B3AC", "#D8D6CE"];

function dateString(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateLabel(value: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  const date = new Date(value.slice(0, 10) + "T12:00:00");
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-US", options);
}

function readableStatus(status: string) {
  return status.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function money(value: number, currency: string, compact = false) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      notation: compact ? "compact" : "standard",
      maximumFractionDigits: compact ? 1 : 2,
      minimumFractionDigits: compact ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString("en-US")}`;
  }
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className={styles.sparkPlaceholder} />;
  const points = values.slice(-30);
  const min = Math.min(...points);
  const max = Math.max(...points);
  const coords = points
    .map((v, i) => `${(i / (points.length - 1)) * 84},${22 - ((v - min) / (max - min || 1)) * 18}`)
    .join(" ");
  return (
    <svg className={styles.sparkline} viewBox="0 0 84 26" aria-hidden="true">
      <polyline points={coords} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

function buildSampleOrdersCsv(rows = 5000): string {
  const customers = [
    "Northwind Logistics",
    "Meridian Systems",
    "Apex Industrial",
    "Vanguard Freight",
    "Helios Energy",
    "Crestline Supply",
    "Solstice Retail",
    "Kestrel Labs",
  ];
  const statuses = ["COMPLETED", "COMPLETED", "COMPLETED", "COMPLETED", "PENDING", "CANCELLED"];
  const lines = ["date,amount,status,customerName"];
  const now = Date.now();
  for (let i = 0; i < rows; i++) {
    const daysAgo = i % 180;
    const d = new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 10);
    const amount = (((i * 73) % 420) + 35 + ((i % 7) * 14.5)).toFixed(2);
    const status = statuses[i % statuses.length];
    const customer = customers[i % customers.length];
    lines.push(`${d},${amount},${status},${customer}`);
  }
  return lines.join("\n");
}

export default function Dashboard() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [datasetId, setDatasetId] = useState("");
  const [range, setRange] = useState<Range>();
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [rangeOpen, setRangeOpen] = useState(false);
  const [data, setData] = useState<ReportAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [group, setGroup] = useState<"day" | "month">("month");
  const [generating, setGenerating] = useState(false);
  const [reportType, setReportType] = useState("SALES_SUMMARY");
  const [showAll, setShowAll] = useState(false);

  const [isDragActive, setIsDragActive] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getDatasets()
      .then((items) => {
        if (!active) return;
        setDatasets(items);
        setDatasetId((current) => current || items[0]?.id || "");
        if (!items.length) setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          api.logout();
          router.replace("/");
        } else {
          setError(err instanceof Error ? err.message : "Could not load datasets.");
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [router, revision]);

  useEffect(() => {
    if (!datasetId) return;
    let active = true;
    api
      .getBuilderPreview(datasetId, undefined, range)
      .then((result) => {
        if (!active) return;
        if (result.mode === "dynamic") {
          setData(null);
          setError("This is a dynamic CSV dataset. Open it in Report Builder for schema-aware charts and formulas.");
          return;
        }
        setData(result);
        setGroup(result.revenueByDate.length > 45 ? "month" : "day");
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load analytics.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [datasetId, range, revision]);

  const chartData = useMemo(() => {
    if (!data) return [];
    if (group === "day") return data.revenueByDate;
    const months = new Map<string, { date: string; revenue: number; orders: number }>();
    for (const row of data.revenueByDate) {
      const key = row.date.slice(0, 7);
      const month = months.get(key) || { date: key + "-01", revenue: 0, orders: 0 };
      month.revenue += row.revenue;
      month.orders += row.orders;
      months.set(key, month);
    }
    return [...months.values()];
  }, [data, group]);

  function prepareRefresh() {
    setLoading(true);
    setError("");
    setData(null);
    setShowAll(false);
  }

  function retry() {
    prepareRefresh();
    setRevision((v) => v + 1);
  }

  function chooseRange(days: number | null) {
    if (days === null) {
      if (range) {
        prepareRefresh();
        setRange(undefined);
      }
    } else {
      const end = new Date();
      const start = new Date();
      start.setDate(start.getDate() - days + 1);
      const next = { fromDate: dateString(start), toDate: dateString(end) };
      if (range?.fromDate !== next.fromDate || range?.toDate !== next.toDate) {
        prepareRefresh();
        setRange(next);
      }
    }
    setRangeOpen(false);
  }

  function openRange() {
    if (!rangeOpen) {
      setDraftFrom(range?.fromDate || "");
      setDraftTo(range?.toDate || "");
    }
    setRangeOpen(!rangeOpen);
  }

  async function handleFileUpload(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Only UTF-8 CSV (.csv) files are supported.");
      return;
    }
    setIsUploading(true);
    setError("");
    try {
      await api.uploadCSVFile(file, {
        name: file.name.replace(/\.csv$/i, ""),
        currency: "USD",
      });
      router.push("/builder");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload CSV file.");
    } finally {
      setIsUploading(false);
    }
  }

  async function handleLoadSample() {
    setIsLoadingSample(true);
    setError("");
    try {
      const csvData = buildSampleOrdersCsv(5000);
      const res = await api.createDataset(
        "Sample Orders (5,000 rows)",
        "USD",
        csvData,
        {
          date: "date",
          amount: "amount",
          status: "status",
          customerName: "customerName",
        },
        "sample-orders-5000.csv"
      );
      if (res?.dataset?.id) {
        prepareRefresh();
        setDatasetId(res.dataset.id);
        setRevision((v) => v + 1);
      } else {
        retry();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sample dataset.");
    } finally {
      setIsLoadingSample(false);
    }
  }

  async function generateReport() {
    if (!datasetId || !data || generating) return;
    const first = data.revenueByDate[0]?.date;
    const last = data.revenueByDate[data.revenueByDate.length - 1]?.date;
    const fromDate = range?.fromDate || first;
    const toDate = range?.toDate || last;
    if (!fromDate || !toDate) return;
    setGenerating(true);
    setError("");
    try {
      const result = await api.createReport(
        {
          reportType,
          datasetId,
          fromDate: fromDate + "T00:00:00.000Z",
          toDate: toDate + "T23:59:59.999Z",
        },
        `dashboard-${Date.now()}`
      );
      if (result.jobId) router.push(`/reports/${result.jobId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate the PDF.");
    } finally {
      setGenerating(false);
    }
  }

  const currency = data?.currency || "USD";
  const daily = data?.revenueByDate || [];
  const kpis = data
    ? [
        { label: "Total value", value: money(data.kpis.totalRevenue, currency), values: daily.map((d) => d.revenue) },
        { label: "Records", value: data.kpis.totalOrders.toLocaleString("en-US"), values: daily.map((d) => d.orders) },
        { label: "Mean value", value: money(data.kpis.avgOrderValue, currency), values: daily.map((d) => (d.orders ? d.revenue / d.orders : 0)) },
        { label: "Completion rate", value: `${data.kpis.completionRate}%`, values: [] },
      ]
    : [];

  return (
    <div className={styles.dashboard}>
      {/* Page Header — clean mono eyebrow, neutral dataset-agnostic copy */}
      <div className={styles.heading}>
        <div>
          <div className={styles.eyebrow}>WORKSPACE</div>
          <h1>Workspace overview</h1>
          <p>Ingest arbitrary CSV datasets, inspect inferred schemas, and render branded PDF reports.</p>
        </div>

        {/* Hide redundant/disabled CTAs when no datasets exist */}
        {datasets.length > 0 && (
          <div className={styles.actions}>
            <Link href="/import" className={styles.secondaryButton}>
              <Upload size={15} /> Import CSV
            </Link>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={generateReport}
              disabled={!data || !data.kpis.totalOrders || generating}
            >
              {generating ? <Loader2 size={15} className={styles.spin} /> : <ArrowDownToLine size={15} />}
              Generate PDF
            </button>
          </div>
        )}
      </div>

      {/* State-aware control bar: rendered ONLY when datasets exist */}
      {datasets.length > 0 && (
        <div className={styles.toolbar}>
          <div className={styles.filters}>
            <label className={styles.selectControl}>
              <Layers3 size={15} />
              <span className={styles.srOnly}>Dataset</span>
              <select
                value={datasetId}
                onChange={(e) => {
                  if (e.target.value !== datasetId) {
                    prepareRefresh();
                    setDatasetId(e.target.value);
                  }
                }}
              >
                {datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>

            <div className={styles.rangeWrap}>
              <button type="button" className={styles.selectControl} onClick={openRange} aria-expanded={rangeOpen}>
                <CalendarDays size={15} />
                {range ? `${dateLabel(range.fromDate, { month: "short", day: "numeric" })} – ${dateLabel(range.toDate)}` : "All time"}
                <ChevronDown size={14} />
              </button>
              {rangeOpen && (
                <div className={styles.rangeMenu}>
                  <div className={styles.menuLabel}>Date range</div>
                  {[7, 30, 90].map((days) => (
                    <button key={days} type="button" onClick={() => chooseRange(days)}>
                      Last {days} days
                    </button>
                  ))}
                  <button type="button" onClick={() => chooseRange(null)}>
                    All time
                  </button>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (draftFrom && draftTo && draftFrom <= draftTo) {
                        if (range?.fromDate !== draftFrom || range?.toDate !== draftTo) prepareRefresh();
                        setRange({ fromDate: draftFrom, toDate: draftTo });
                        setRangeOpen(false);
                      }
                    }}
                    className={styles.customRange}
                  >
                    <label>
                      From
                      <input type="date" required value={draftFrom} max={draftTo || undefined} onChange={(e) => setDraftFrom(e.target.value)} />
                    </label>
                    <label>
                      To
                      <input type="date" required value={draftTo} min={draftFrom || undefined} onChange={(e) => setDraftTo(e.target.value)} />
                    </label>
                    <button type="submit">Apply dates</button>
                  </form>
                </div>
              )}
            </div>

            <div className={styles.reportSelect}>
              <select aria-label="PDF report type" value={reportType} onChange={(e) => setReportType(e.target.value)}>
                <option value="SALES_SUMMARY">Summary report</option>
                <option value="ORDER_ANALYTICS">Distribution report</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className={styles.error}>
          <span>{error}</span>
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className={styles.loadingState} role="status">
          <Loader2 className={styles.spin} size={18} />
          <span>LOADING WORKSPACE…</span>
        </div>
      ) : datasets.length === 0 ? (
        /* High-utility Architectural CSV Dropzone Empty State */
        <div
          className={`${styles.dropzone} ${isDragActive ? styles.dropzoneActive : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragActive(true);
          }}
          onDragLeave={() => setIsDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragActive(false);
            const file = e.dataTransfer.files?.[0];
            void handleFileUpload(file);
          }}
        >
          <div className={styles.dropzoneIcon}>
            {isUploading ? <Loader2 size={20} className={styles.spin} /> : <Upload size={20} />}
          </div>
          <h2>Drop a CSV file to begin</h2>
          <p>
            Upload any tabular CSV to detect column types, add calculated formulas, and generate a branded PDF report.
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => void handleFileUpload(e.target.files?.[0])}
          />

          <div className={styles.dropzoneActions}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading || isLoadingSample}
              className={styles.primaryButton}
            >
              {isUploading ? <Loader2 size={15} className={styles.spin} /> : <Upload size={15} />}
              {isUploading ? "Uploading…" : "Upload CSV"}
            </button>

            <button
              type="button"
              onClick={() => void handleLoadSample()}
              disabled={isUploading || isLoadingSample}
              className={styles.secondaryButton}
            >
              {isLoadingSample ? <Loader2 size={15} className={styles.spin} /> : <Database size={15} />}
              {isLoadingSample ? "Loading sample…" : "Load 5,000-row sample"}
            </button>
          </div>

          <div className={styles.specLine}>
            MAX 25MB · UTF-8 CSV · ASYNC HTTP 202 PROCESSING
          </div>
        </div>
      ) : !data ? (
        <div className={styles.loadingState}>
          <span>No preview available for the selected dataset.</span>
          <Link href="/builder" className={styles.textButton}>
            Open Report Builder →
          </Link>
        </div>
      ) : (
        <>
          <section className={styles.kpiGrid} aria-label="Dataset metrics">
            {kpis.map((kpi) => (
              <article key={kpi.label} className={styles.kpi}>
                <div className={styles.kpiTop}>
                  <span>{kpi.label}</span>
                </div>
                <div className={styles.kpiValue}>{kpi.value}</div>
                <div className={styles.kpiBottom}>
                  <span>
                    {kpi.label === "Completion rate"
                      ? `${data.kpis.completedOrders.toLocaleString("en-US")} completed`
                      : "Selected period"}
                  </span>
                  {kpi.label === "Completion rate" ? (
                    <span className={styles.progressTrack}>
                      <span style={{ width: `${Math.min(100, data.kpis.completionRate)}%` }} />
                    </span>
                  ) : (
                    <Sparkline values={kpi.values} />
                  )}
                </div>
              </article>
            ))}
          </section>

          <div className={styles.chartGrid}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2>Value over time</h2>
                  <p>Aggregated across the selected date range</p>
                </div>
                <select
                  aria-label="Chart interval"
                  className={styles.interval}
                  value={group}
                  onChange={(e) => setGroup(e.target.value as "day" | "month")}
                >
                  <option value="day">Daily</option>
                  <option value="month">Monthly</option>
                </select>
              </div>
              <div className={styles.chart}>
                {chartData.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="rfCobaltArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#0047FF" stopOpacity={0.14} />
                          <stop offset="100%" stopColor="#0047FF" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="#D8D6CE" strokeDasharray="2 3" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickLine={false}
                        axisLine={{ stroke: "#D8D6CE" }}
                        minTickGap={32}
                        tick={{ fill: "#5C5C60", fontSize: 11, fontFamily: "var(--font-mono)" }}
                        tickFormatter={(v) =>
                          dateLabel(String(v), group === "month" ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" })
                        }
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={72}
                        tick={{ fill: "#5C5C60", fontSize: 11, fontFamily: "var(--font-mono)" }}
                        tickFormatter={(v) => money(Number(v), currency, true)}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: 0,
                          border: "1px solid #0A0A0C",
                          background: "#FAF9F6",
                          color: "#0A0A0C",
                          boxShadow: "none",
                          fontFamily: "var(--font-mono)",
                          fontSize: 12,
                        }}
                        labelFormatter={(v) => dateLabel(String(v))}
                        formatter={(v) => [money(Number(v), currency), "Value"]}
                      />
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        stroke="#0047FF"
                        strokeWidth={2}
                        fill="url(#rfCobaltArea)"
                        dot={chartData.length === 1}
                        activeDot={{ r: 4, fill: "#0047FF" }}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className={styles.chartEmpty}>No records in this period.</div>
                )}
              </div>
              <div className={styles.legend}>
                <span className={styles.legendDot} style={{ background: "#0047FF" }} /> VALUE
              </div>
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2>Status distribution</h2>
                  <p>Breakdown across records</p>
                </div>
              </div>
              {data.ordersByStatus.length ? (
                <>
                  <div className={styles.donut}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={data.ordersByStatus}
                          dataKey="count"
                          nameKey="status"
                          innerRadius="72%"
                          outerRadius="94%"
                          paddingAngle={data.ordersByStatus.length > 1 ? 2 : 0}
                          stroke="none"
                          isAnimationActive={false}
                        >
                          {data.ordersByStatus.map((s, i) => (
                            <Cell key={s.status} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(v) => [Number(v).toLocaleString("en-US"), "Records"]} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className={styles.donutCenter}>
                      <strong>{data.kpis.totalOrders.toLocaleString("en-US")}</strong>
                      <span>Records</span>
                    </div>
                  </div>
                  <div className={styles.statusList}>
                    {data.ordersByStatus.map((s, i) => (
                      <div key={s.status}>
                        <span className={styles.legendDot} style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
                        <span>{readableStatus(s.status)}</span>
                        <strong>{s.percent}%</strong>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className={styles.chartEmpty}>No records in this period.</div>
              )}
            </section>
          </div>

          <div className={styles.detailGrid}>
            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2>Top segments</h2>
                  <p>Ranked by cumulative value</p>
                </div>
              </div>
              {data.revenueByCategory.length ? (
                <div className={styles.customerList}>
                  {data.revenueByCategory.slice(0, 5).map((c, i) => (
                    <div className={styles.customer} key={c.category}>
                      <div>
                        <span>{c.category}</span>
                        <strong>{money(c.revenue, currency, true)}</strong>
                      </div>
                      <div className={styles.barTrack}>
                        <span
                          style={{
                            width: `${(Math.max(0, c.revenue) / Math.max(1, ...data.revenueByCategory.map((x) => x.revenue))) * 100}%`,
                            background: i === 0 ? "#0047FF" : "#0A0A0C",
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.chartEmpty}>No segment data in this period.</div>
              )}
            </section>

            <section className={styles.panel}>
              <div className={styles.panelHeader}>
                <div>
                  <h2>Period summary</h2>
                  <p>Aggregate snapshot</p>
                </div>
              </div>
              <div className={styles.summaryList}>
                <div>
                  <span>Total records</span>
                  <strong>{data.kpis.totalOrders.toLocaleString("en-US")}</strong>
                </div>
                <div>
                  <span>Completed</span>
                  <strong>{data.kpis.completedOrders.toLocaleString("en-US")}</strong>
                </div>
                <div>
                  <span>Remaining</span>
                  <strong>{(data.kpis.totalOrders - data.kpis.completedOrders).toLocaleString("en-US")}</strong>
                </div>
                <div>
                  <span>Completion rate</span>
                  <strong>{data.kpis.completionRate}%</strong>
                </div>
              </div>
            </section>
          </div>

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <div>
                <h2>Top records</h2>
                <p>Highest-value entries in the selected period</p>
              </div>
              {data.topOrders.length > 5 && (
                <button type="button" className={styles.textButton} onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show less" : "Show all"}
                </button>
              )}
            </div>
            {data.topOrders.length ? (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Segment</th>
                      <th>Record ID</th>
                      <th>Date</th>
                      <th>Status</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topOrders.slice(0, showAll ? 50 : 5).map((order) => (
                      <tr key={order.id}>
                        <td>{order.customerName || "Unknown"}</td>
                        <td className={styles.mono}>#{order.id.slice(0, 8)}</td>
                        <td className={styles.mono}>{dateLabel(order.createdAt)}</td>
                        <td>
                          <span
                            className={`${styles.statusTag} ${
                              order.status === "PROCESSING" || order.status === "PENDING"
                                ? styles.statusTagActive
                                : order.status === "CANCELLED"
                                ? styles.statusTagMuted
                                : ""
                            }`}
                          >
                            {readableStatus(order.status)}
                          </span>
                        </td>
                        <td>{money(order.amount, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.chartEmpty}>No records in this period.</div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
