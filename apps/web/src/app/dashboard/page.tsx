"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownToLine, BarChart3, CalendarDays, CheckCircle2, ChevronDown,
  CircleDollarSign, FileText, Layers3, Loader2, ShoppingBag, Upload, Wallet,
} from "lucide-react";
import {
  Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { api, ApiError, Dataset, ReportAnalyticsData } from "@/lib/api";
import styles from "../dashboard.module.css";

type Range = { fromDate: string; toDate: string } | undefined;
const COLORS = ["#4965ed", "#20a58b", "#e3a13d", "#8a70d6", "#df7185", "#6c819e"];

function dateString(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateLabel(value: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  const date = new Date(value.slice(0, 10) + "T12:00:00");
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-US", options);
}

function readableStatus(status: string) {
  return status.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

function money(value: number, currency: string, compact = false) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency", currency, notation: compact ? "compact" : "standard",
      maximumFractionDigits: compact ? 1 : 2, minimumFractionDigits: compact ? 0 : 2,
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
  const coords = points.map((v, i) => `${(i / (points.length - 1)) * 84},${26 - ((v - min) / (max - min || 1)) * 22}`).join(" ");
  return (
    <svg className={styles.sparkline} viewBox="0 0 84 30" aria-hidden="true">
      <polyline points={coords} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Dashboard() {
  const router = useRouter();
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

  useEffect(() => {
    if (!localStorage.getItem("auth_token")) {
      router.replace("/login");
      return;
    }
    let active = true;
    api.getDatasets().then(items => {
      if (!active) return;
      setDatasets(items);
      setDatasetId(current => current || items[0]?.id || "");
      if (!items.length) setLoading(false);
    }).catch(err => {
      if (!active) return;
      if (err instanceof ApiError && err.status === 401) {
        api.logout();
        router.replace("/login");
      } else {
        setError(err instanceof Error ? err.message : "Could not load datasets.");
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [router, revision]);

  useEffect(() => {
    if (!datasetId) return;
    let active = true;
    api.getBuilderPreview(datasetId, undefined, range).then(result => {
      if (!active) return;
      if (result.mode === "dynamic") {
        setData(null);
        setError("Selected dataset is a dynamic CSV. Open it in Report Builder or CSV Import for schema-aware analytics.");
        return;
      }
      setData(result);
      setGroup(result.revenueByDate.length > 45 ? "month" : "day");
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : "Could not load analytics.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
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
    setRevision(v => v + 1);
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
      const result = await api.createReport({
        reportType, datasetId, fromDate: fromDate + "T00:00:00.000Z", toDate: toDate + "T23:59:59.999Z",
      }, `dashboard-${Date.now()}`);
      if (result.jobId) router.push(`/reports/${result.jobId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate the PDF.");
    } finally {
      setGenerating(false);
    }
  }

  const currency = data?.currency || "USD";
  const daily = data?.revenueByDate || [];
  const kpis = data ? [
    { label: "Total revenue", value: money(data.kpis.totalRevenue, currency), icon: CircleDollarSign, values: daily.map(d => d.revenue), color: "blue" },
    { label: "Total orders", value: data.kpis.totalOrders.toLocaleString("en-US"), icon: ShoppingBag, values: daily.map(d => d.orders), color: "violet" },
    { label: "Avg. order value", value: money(data.kpis.avgOrderValue, currency), icon: Wallet, values: daily.map(d => d.orders ? d.revenue / d.orders : 0), color: "teal" },
    { label: "Completion rate", value: `${data.kpis.completionRate}%`, icon: CheckCircle2, values: [], color: "amber" },
  ] : [];

  return (
    <div className={styles.dashboard}>
      <div className={styles.heading}>
        <div>
          <div className={styles.eyebrow}><span className={styles.eyebrowIcon}><BarChart3 size={14} /></span> ANALYTICS OVERVIEW</div>
          <h1>Sales performance</h1>
          <p>Monitor revenue, orders, and customer activity across your dataset.</p>
        </div>
        <div className={styles.actions}>
          <Link href="/import" className={styles.secondaryButton}><Upload size={16} /> Import data</Link>
          <button className={styles.primaryButton} onClick={generateReport} disabled={!data || !data.kpis.totalOrders || generating}>
            {generating ? <Loader2 size={16} className={styles.spin} /> : <ArrowDownToLine size={16} />} Generate PDF
          </button>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.filters}>
          <label className={styles.selectControl}>
            <Layers3 size={16} />
            <span className={styles.srOnly}>Dataset</span>
            <select value={datasetId} onChange={e => {
              if (e.target.value !== datasetId) {
                prepareRefresh();
                setDatasetId(e.target.value);
              }
            }} disabled={!datasets.length}>
              {!datasets.length && <option value="">Select dataset</option>}
              {datasets.map(ds => <option key={ds.id} value={ds.id}>{ds.name}</option>)}
            </select>
            <ChevronDown size={14} />
          </label>
          <div className={styles.rangeWrap}>
            <button className={styles.selectControl} onClick={openRange} aria-expanded={rangeOpen}>
              <CalendarDays size={16} />
              {range ? `${dateLabel(range.fromDate, { month: "short", day: "numeric" })} – ${dateLabel(range.toDate)}` : "All time"}
              <ChevronDown size={14} />
            </button>
            {rangeOpen && <div className={styles.rangeMenu}>
              <div className={styles.menuLabel}>Date range</div>
              {[7, 30, 90].map(days => <button key={days} onClick={() => chooseRange(days)}>Last {days} days</button>)}
              <button onClick={() => chooseRange(null)}>All time</button>
              <form onSubmit={e => {
                e.preventDefault();
                if (draftFrom && draftTo && draftFrom <= draftTo) {
                  if (range?.fromDate !== draftFrom || range?.toDate !== draftTo) prepareRefresh();
                  setRange({ fromDate: draftFrom, toDate: draftTo });
                  setRangeOpen(false);
                }
              }} className={styles.customRange}>
                <label>From<input type="date" required value={draftFrom} max={draftTo || undefined} onChange={e => setDraftFrom(e.target.value)} /></label>
                <label>To<input type="date" required value={draftTo} min={draftFrom || undefined} onChange={e => setDraftTo(e.target.value)} /></label>
                <button type="submit">Apply dates</button>
              </form>
            </div>}
          </div>
        </div>
        <label className={styles.reportSelect}>PDF type
          <select value={reportType} onChange={e => setReportType(e.target.value)}>
            <option value="SALES_SUMMARY">Sales summary</option>
            <option value="ORDER_ANALYTICS">Order analytics</option>
          </select>
        </label>
      </div>

      {error && <div role="alert" className={styles.error}>{error} <button onClick={retry}>Retry</button></div>}
      {loading ? (
        <div className={styles.empty} role="status"><Loader2 className={styles.spin} size={22} /> Loading analytics…</div>
      ) : !data ? (
        <div className={styles.empty}>
          <FileText size={25} />
          <strong>{datasets.length ? "Analytics unavailable" : "No datasets yet"}</strong>
          <span>{datasets.length ? "Select a dataset or retry loading analytics." : "Import a CSV to see your sales performance."}</span>
          {!datasets.length && <Link href="/import" className={styles.primaryButton}><Upload size={16} /> Import data</Link>}
        </div>
      ) : <>
        <section className={styles.kpiGrid} aria-label="Performance metrics">
          {kpis.map(kpi => <article key={kpi.label} className={`${styles.kpi} ${styles[kpi.color]}`}>
            <div className={styles.kpiTop}><span>{kpi.label}</span><span className={styles.kpiIcon}><kpi.icon size={18} /></span></div>
            <div className={styles.kpiValue}>{kpi.value}</div>
            <div className={styles.kpiBottom}>
              <span>{kpi.label === "Completion rate" ? `${data.kpis.completedOrders.toLocaleString("en-US")} completed` : "Selected period"}</span>
              {kpi.label === "Completion rate"
                ? <span className={styles.progressTrack}><span style={{ width: `${Math.min(100, data.kpis.completionRate)}%` }} /></span>
                : <Sparkline values={kpi.values} />}
            </div>
          </article>)}
        </section>

        <div className={styles.chartGrid}>
          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <div><h2>Revenue trend</h2><p>Revenue over the selected period</p></div>
              <select aria-label="Revenue chart interval" className={styles.interval} value={group} onChange={e => setGroup(e.target.value as "day" | "month")}>
                <option value="day">Daily</option><option value="month">Monthly</option>
              </select>
            </div>
            <div className={styles.chart}>
              {chartData.length ? <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                  <defs><linearGradient id="dashboardRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4965ed" stopOpacity={0.23} />
                    <stop offset="100%" stopColor="#4965ed" stopOpacity={0.015} />
                  </linearGradient></defs>
                  <CartesianGrid stroke="#e8ebf0" strokeDasharray="3 4" vertical={false} />
                  <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={32} tick={{ fill: "#687588", fontSize: 11 }}
                    tickFormatter={v => dateLabel(String(v), group === "month" ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" })} />
                  <YAxis tickLine={false} axisLine={false} width={72} tick={{ fill: "#687588", fontSize: 11 }} tickFormatter={v => money(Number(v), currency, true)} />
                  <Tooltip contentStyle={{ borderRadius: 10, border: "1px solid #dfe5ee", boxShadow: "0 6px 20px #17212f12", color: "#17212f" }}
                    labelFormatter={v => dateLabel(String(v))} formatter={v => [money(Number(v), currency), "Revenue"]} />
                  <Area type="monotone" dataKey="revenue" stroke="#4965ed" strokeWidth={2.5} fill="url(#dashboardRevenue)" dot={chartData.length === 1} activeDot={{ r: 5 }} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer> : <div className={styles.chartEmpty}>No revenue in this period.</div>}
            </div>
            <div className={styles.legend}><span className={styles.legendDot} style={{ background: COLORS[0] }} /> Revenue</div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelHeader}><div><h2>Order status</h2><p>Distribution of orders</p></div></div>
            {data.ordersByStatus.length ? <>
              <div className={styles.donut}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={data.ordersByStatus} dataKey="count" nameKey="status" innerRadius="72%" outerRadius="94%" paddingAngle={data.ordersByStatus.length > 1 ? 3 : 0} stroke="none" isAnimationActive={false}>
                      {data.ordersByStatus.map((s, i) => <Cell key={s.status} fill={COLORS[i % COLORS.length]} />)}
                    </Pie>
                    <Tooltip formatter={v => [Number(v).toLocaleString("en-US"), "Orders"]} />
                  </PieChart>
                </ResponsiveContainer>
                <div className={styles.donutCenter}><strong>{data.kpis.totalOrders.toLocaleString("en-US")}</strong><span>Orders</span></div>
              </div>
              <div className={styles.statusList}>{data.ordersByStatus.map((s, i) => <div key={s.status}>
                <span className={styles.legendDot} style={{ background: COLORS[i % COLORS.length] }} />
                <span>{readableStatus(s.status)}</span><strong>{s.percent}%</strong>
              </div>)}</div>
            </> : <div className={styles.chartEmpty}>No orders in this period.</div>}
          </section>
        </div>

        <div className={styles.detailGrid}>
          <section className={styles.panel}>
            <div className={styles.panelHeader}><div><h2>Top customers</h2><p>Ranked by revenue</p></div></div>
            {data.revenueByCategory.length ? <div className={styles.customerList}>
              {data.revenueByCategory.slice(0, 5).map((c, i) => <div className={styles.customer} key={c.category}>
                <div><span>{c.category}</span><strong>{money(c.revenue, currency, true)}</strong></div>
                <div className={styles.barTrack}><span style={{ width: `${Math.max(0, c.revenue) / Math.max(1, ...data.revenueByCategory.map(x => x.revenue)) * 100}%`, background: COLORS[i % COLORS.length] }} /></div>
              </div>)}
            </div> : <div className={styles.chartEmpty}>No customer activity in this period.</div>}
          </section>
          <section className={styles.panel}>
            <div className={styles.panelHeader}><div><h2>Period summary</h2><p>Order activity at a glance</p></div></div>
            <div className={styles.summaryList}>
              <div><span>Orders placed</span><strong>{data.kpis.totalOrders.toLocaleString("en-US")}</strong></div>
              <div><span>Orders completed</span><strong>{data.kpis.completedOrders.toLocaleString("en-US")}</strong></div>
              <div><span>Not completed</span><strong>{(data.kpis.totalOrders - data.kpis.completedOrders).toLocaleString("en-US")}</strong></div>
              <div><span>Completion rate</span><strong>{data.kpis.completionRate}%</strong></div>
            </div>
          </section>
        </div>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div><h2>Top orders</h2><p>Highest-value orders in the selected period</p></div>
            {data.topOrders.length > 5 && <button className={styles.textButton} onClick={() => setShowAll(!showAll)}>{showAll ? "Show less" : "Show all"}</button>}
          </div>
          {data.topOrders.length ? <div className={styles.tableWrap}><table className={styles.table}>
            <thead><tr><th>Customer</th><th>Order ID</th><th>Date</th><th>Status</th><th>Amount</th></tr></thead>
            <tbody>{data.topOrders.slice(0, showAll ? 50 : 5).map(order => <tr key={order.id}>
              <td>{order.customerName || "Unknown"}</td><td className={styles.muted}>#{order.id.slice(0, 8)}</td>
              <td className={styles.muted}>{dateLabel(order.createdAt)}</td>
              <td><span className={`${styles.statusPill} ${order.status === "COMPLETED" ? styles.completed : order.status === "CANCELLED" ? styles.cancelled : ""}`}>{readableStatus(order.status)}</span></td>
              <td>{money(order.amount, currency)}</td>
            </tr>)}</tbody>
          </table></div> : <div className={styles.chartEmpty}>No orders in this period.</div>}
        </section>
      </>}
    </div>
  );
}
