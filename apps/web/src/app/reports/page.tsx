"use client";

import { useEffect, useState, useRef, useCallback, Suspense } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { api, ApiError, ReportJob } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import styles from "../workspace.module.css";
import {
  RefreshCw,
  FileText,
  ChevronRight,
  ChevronLeft,
  AlertCircle,
  Loader2,
  Search,
  MoreHorizontal,
  Trash2,
  Calendar,
  AlertTriangle,
  X,
  CheckCircle2,
  Clock
} from "lucide-react";

export default function ReportsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 animate-pulse">
          <div className="h-10 w-48 bg-slate-100 rounded-lg" />
          <div className="h-24 bg-slate-50 rounded-2xl border border-slate-200" />
          <div className="h-96 bg-slate-50 rounded-2xl border border-slate-200" />
        </div>
      }
    >
      <ReportsHistory />
    </Suspense>
  );
}

function ReportsHistory() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const [reports, setReports] = useState<ReportJob[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // Filter & Search states
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [showDatePicker, setShowDatePicker] = useState(false);

  // Pagination states: default 20 per page, dynamic page from route
  const pageParam = searchParams.get("page");
  const initialPage = pageParam ? Math.max(1, parseInt(pageParam, 10) || 1) : 1;
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState(20);

  // Action Menu & Deletion Dialog
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [reportToDelete, setReportToDelete] = useState<ReportJob | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const datePickerRef = useRef<HTMLDivElement>(null);

  // Close menus on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (datePickerRef.current && !datePickerRef.current.contains(event.target as Node)) {
        setShowDatePicker(false);
      }
      setOpenMenuId(null);
    }
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, []);

  const fetchReports = useCallback(async () => {
    if (!localStorage.getItem("auth_token")) {
      router.push("/login");
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setLoadError("");
      const res = await api.getReports({
        page,
        limit: pageSize,
        status: statusFilter === "ALL" ? undefined : statusFilter,
        search: search.trim() || undefined,
        sort: sortOrder,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined
      });

      setReports(res.data || []);
      setTotal(res.total ?? (res.data ? res.data.length : 0));
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        api.logout();
        router.push("/login");
      } else {
        setLoadError(err instanceof TypeError
          ? "Cannot reach the report service. Check that the API is running, then refresh."
          : "Could not load reports. Try refreshing the list.");
      }
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, statusFilter, search, sortOrder, fromDate, toDate, router]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchReports();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, statusFilter, search, sortOrder, fromDate, toDate]);

  // Sync page state when URL query changes (e.g. browser back/forward buttons)
  const pageInUrl = searchParams.get("page");
  useEffect(() => {
    const parsedPage = pageInUrl ? Math.max(1, parseInt(pageInUrl, 10) || 1) : 1;
    if (parsedPage !== page) {
      // Defer state sync to avoid synchronous cascading render warning
      queueMicrotask(() => setPage(parsedPage));
    }
  }, [pageInUrl, page]);

  // Dynamic route update on page change
  const handlePageChange = useCallback(
    (newPage: number) => {
      const validTotalPages = Math.max(1, Math.ceil(total / pageSize));
      if (newPage < 1 || (total > 0 && newPage > validTotalPages) || newPage === page) return;
      setPage(newPage);

      const params = new URLSearchParams(searchParams.toString());
      if (newPage <= 1) {
        params.delete("page");
      } else {
        params.set("page", String(newPage));
      }
      const query = params.toString();
      router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [page, total, pageSize, searchParams, pathname, router]
  );

  const resetPageToFirst = useCallback(() => {
    setPage(1);
    if (searchParams.has("page")) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("page");
      const query = params.toString();
      router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }
  }, [searchParams, pathname, router]);

  // Reset page when filters change
  const handleSearchChange = (val: string) => {
    setSearch(val);
    resetPageToFirst();
  };

  const handleStatusChange = (val: string) => {
    setStatusFilter(val);
    resetPageToFirst();
  };

  const handleSortChange = (val: "newest" | "oldest") => {
    setSortOrder(val);
    resetPageToFirst();
  };

  const handleClearDateFilter = () => {
    setFromDate("");
    setToDate("");
    setShowDatePicker(false);
    resetPageToFirst();
  };

  // Delete Action
  const handleDeleteConfirm = async () => {
    if (!reportToDelete) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteReport(reportToDelete.id);
      setReportToDelete(null);
      // Refresh list
      await fetchReports();
    } catch (err: unknown) {
      console.error("Failed to delete report:", err);
      setDeleteError(err instanceof Error ? err.message : "Failed to delete report");
    } finally {
      setIsDeleting(false);
    }
  };

  // Status Styling
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "COMPLETED":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-700 border border-emerald-500/20">
            <CheckCircle2 className="w-3 h-3 text-emerald-700" />
            COMPLETED
          </span>
        );
      case "PROCESSING":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/10 text-amber-700 border border-amber-500/20">
            <Loader2 className="w-3 h-3 text-amber-700 animate-spin" />
            PROCESSING
          </span>
        );
      case "FAILED":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/10 text-rose-700 border border-rose-500/20">
            <AlertCircle className="w-3 h-3 text-rose-700" />
            FAILED
          </span>
        );
      case "QUEUED":
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-500/10 text-blue-700 border border-blue-500/20">
            <Clock className="w-3 h-3 text-blue-700" />
            QUEUED
          </span>
        );
    }
  };

  // Date Formatter: "Oct 24, 2026 · 5:06 PM"
  const formatDateTime = (dateStr?: string) => {
    if (!dateStr) return "";
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const dateFormatted = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    });
    const timeFormatted = d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    });
    return `${dateFormatted} · ${timeFormatted}`;
  };

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const renderPageNumbers = () => {
    const pages: (number | string)[] = [];
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      if (page <= 3) {
        pages.push(1, 2, 3, "...", totalPages);
      } else if (page >= totalPages - 2) {
        pages.push(1, "...", totalPages - 2, totalPages - 1, totalPages);
      } else {
        pages.push(1, "...", page, "...", totalPages);
      }
    }

    return pages.map((p, idx) => {
      if (p === "...") {
        return (
          <span key={`ellipsis-${idx}`} className="px-1.5 py-1 text-xs text-slate-500 select-none">
            …
          </span>
        );
      }
      const pageNum = Number(p);
      const isActive = pageNum === page;
      return (
        <button
          key={`page-${pageNum}`}
          type="button"
          onClick={() => handlePageChange(pageNum)}
          className={`h-8 min-w-[32px] px-2 rounded-lg text-xs font-medium select-none transition-all duration-200 ${
            isActive
              ? "bg-blue-50 text-blue-700 font-semibold cursor-default"
              : "cursor-pointer text-slate-600 hover:text-blue-700 hover:bg-slate-100 hover:border-white/15 border border-transparent hover:scale-105 active:scale-95"
          }`}
          aria-label={`Go to page ${pageNum}`}
          aria-current={isActive ? "page" : undefined}
        >
          {pageNum}
        </button>
      );
    });
  };

  return (
    <div className={styles.workspace}>
      {/* Header */}
      <div className={styles.heading}>
        <div>
          <h1>Reports</h1>
          <p>Manage generated reports and their status.</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={fetchReports}
          disabled={loading}
          className="border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 hover:text-blue-700 transition-colors"
        >
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Modern Filter Toolbar */}
      <div className={styles.filters}>
        {/* Row 1: Search & Status Dropdown */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600" />
            <input
              type="text"
              placeholder="Search reports..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-9 py-2 text-sm text-slate-900 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500/50 focus:border-blue-500/50 transition-all"
            />
            {search && (
              <button
                onClick={() => handleSearchChange("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-blue-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Status Dropdown */}
          <div className="relative sm:w-48">
            <select
              value={statusFilter}
              onChange={(e) => handleStatusChange(e.target.value)}
              className="w-full appearance-none bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500/50 cursor-pointer transition-all pr-8"
            >
              <option value="ALL" className="bg-white text-slate-900">All statuses</option>
              <option value="COMPLETED" className="bg-white text-slate-900">Completed</option>
              <option value="PROCESSING" className="bg-white text-slate-900">Processing</option>
              <option value="QUEUED" className="bg-white text-slate-900">Queued</option>
              <option value="FAILED" className="bg-white text-slate-900">Failed</option>
            </select>
            <div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 text-xs">
              ▾
            </div>
          </div>
        </div>

        {/* Row 2: Date Range Filter & Sort Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-100">
          {/* Date Range Popover Button */}
          <div className="relative" ref={datePickerRef}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowDatePicker(!showDatePicker);
              }}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-medium transition-all ${fromDate || toDate
                ? "bg-blue-500/10 border-blue-500/30 text-blue-700"
                : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                }`}
            >
              <Calendar className="h-3.5 w-3.5 text-slate-600" />
              <span>
                {fromDate || toDate
                  ? `${fromDate || "Start"} → ${toDate || "End"}`
                  : "Date range"}
              </span>
              <span className="text-slate-500 text-[10px]">▾</span>
            </button>

            {/* Date Picker Popover */}
            {showDatePicker && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 top-full mt-2 z-50 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-md     space-y-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <span className="text-xs font-semibold text-slate-900">Filter by Creation Date</span>
                  {(fromDate || toDate) && (
                    <button
                      onClick={handleClearDateFilter}
                      className="text-[11px] text-slate-600 hover:text-blue-700 transition-colors"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  <div>
                    <label className="text-[11px] text-slate-600 block mb-1">From Date</label>
                    <input
                      type="date"
                      value={fromDate}
                      onChange={(e) => {
                        setFromDate(e.target.value);
                        resetPageToFirst();
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-600 block mb-1">To Date</label>
                    <input
                      type="date"
                      value={toDate}
                      onChange={(e) => {
                        setToDate(e.target.value);
                        resetPageToFirst();
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <Button
                    size="sm"
                    className="h-7 text-xs bg-blue-600 hover:bg-blue-700 text-white"
                    onClick={() => setShowDatePicker(false)}
                  >
                    Apply
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Sort Dropdown */}
          <div className="flex items-center gap-2 ml-auto">
            <div className="relative">
              <select
                value={sortOrder}
                onChange={(e) => handleSortChange(e.target.value as "newest" | "oldest")}
                className="appearance-none bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500/50 cursor-pointer pr-7 transition-all"
              >
                <option value="newest" className="bg-white text-slate-900">Newest first</option>
                <option value="oldest" className="bg-white text-slate-900">Oldest first</option>
              </select>
              <div className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-600 text-[10px]">
                ▾
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Reports List Card */}
      {loadError && <div role="alert" className={styles.loadError}>{loadError} <button onClick={fetchReports}>Retry</button></div>}
      <Card className={styles.reportList}>
        <CardContent className="p-0">
          {!loading && reports.length > 0 && <div className={styles.tableHead} aria-hidden="true"><span>Report</span><span>Status</span><span>Created</span><span /></div>}
          {loading ? (
            <div className="divide-y divide-white/5" role="status" aria-label="Loading reports">
              {Array.from({ length: 5 }, (_, idx) => (
                <div key={idx} className="flex items-center justify-between p-4 px-6 animate-pulse">
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-3">
                      <div className="h-4 w-36 rounded-md bg-slate-100" />
                      <div className="h-5 w-20 rounded-full bg-slate-100" />
                    </div>
                    <div className="h-3 w-48 rounded bg-slate-100" />
                  </div>
                  <div className="h-5 w-5 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          ) : reports.length === 0 ? (
            <div className="p-16 text-center text-muted-foreground flex flex-col items-center">
              <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center mb-3">
                <FileText className="h-6 w-6 text-slate-600" />
              </div>
              <p className="text-slate-900 font-medium text-base">No reports found</p>
              <p className="text-xs text-slate-600 mt-1 max-w-sm">
                {search || statusFilter !== "ALL" || fromDate || toDate
                  ? "No reports match your active filter criteria. Try clearing some filters."
                  : "Generate your first report from the dashboard to see it here."}
              </p>
              {(search || statusFilter !== "ALL" || fromDate || toDate) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("ALL");
                    setFromDate("");
                    setToDate("");
                    resetPageToFirst();
                  }}
                  className="mt-4 border-slate-200 text-xs"
                >
                  Reset all filters
                </Button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-white/5">
              {reports.map((report) => (
                <div
                  key={report.id}
                  className={styles.reportRow}
                >
                  {/* Left Column: Title, Badge, Dates */}
                  <div className={styles.reportName}>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Link href={`/reports/${report.id}`} className="font-semibold text-sm text-slate-900">
                        {report.reportType.toLowerCase().replace(/_/g, " ").replace(/^./, c => c.toUpperCase())}
                      </Link>
                      {report.status === "FAILED" && report.errorMessage && (
                        <span
                          className="text-xs text-rose-700/90 max-w-xs truncate"
                          title={report.errorMessage}
                        >
                          {report.errorMessage}
                        </span>
                      )}
                    </div>

                    {/* Clean Dates with proper ' · ' separator (eliminating any 'ò' artifact) */}
                    <p className="text-xs text-slate-600 flex flex-wrap items-center gap-1.5">
                      {report.dataset?.name && (
                        <span className="text-slate-500">{report.dataset.name}</span>
                      )}
                    </p>
                  </div>
                  <div>{getStatusBadge(report.status)}</div>
                  <time className={styles.reportDate} dateTime={report.createdAt}>{formatDateTime(report.createdAt)}</time>

                  {/* Right Actions: '···' Menu + Chevron */}
                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Action Menu (···) */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(openMenuId === report.id ? null : report.id);
                        }}
                        className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-600 hover:text-blue-700 hover:bg-slate-100 transition-colors"
                        title="Actions"
                        aria-label="Actions menu"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>

                      {/* Dropdown Menu */}
                      {openMenuId === report.id && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-0 top-full mt-1.5 z-50 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-md    "
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              router.push(`/reports/${report.id}`);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-700 hover:text-blue-700 hover:bg-slate-100 transition-colors text-left"
                          >
                            <FileText className="h-3.5 w-3.5 text-slate-600" />
                            View details
                          </button>

                          <div className="my-1 border-t border-slate-100" />

                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setReportToDelete(report);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-rose-700 hover:text-rose-800 hover:bg-rose-50 transition-colors text-left"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-700" />
                            Delete report
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Chevron Link */}
                    <button
                      type="button"
                      onClick={() => router.push(`/reports/${report.id}`)}
                      className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 group-hover:text-blue-700 transition-colors"
                      aria-label="View report"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Numbered Pagination Toolbar */}
          {!loading && total > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 px-5 border-t border-slate-100 bg-slate-50">
              {/* Left: Summary text */}
              <div className="text-xs text-slate-600">
                Showing{" "}
                <span className="font-semibold text-slate-900">
                  {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)}
                </span>{" "}
                of <span className="font-semibold text-slate-900">{total}</span> reports
              </div>

              {/* Right: Numbered Pagination Controls & Page Size */}
              <div className="flex items-center gap-1.5">
                {/* Previous Button (<) with cursor-pointer & micro-interactions */}
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => handlePageChange(page - 1)}
                  className={`group relative h-8 w-8 rounded-lg flex items-center justify-center border border-slate-200 transition-all duration-200 select-none ${
                    page <= 1
                      ? "opacity-30 cursor-not-allowed bg-slate-50 text-slate-400"
                      : "cursor-pointer bg-slate-50 text-slate-700 hover:text-blue-700 hover:bg-slate-100 hover:border-slate-300 "
                  }`}
                  aria-label="Previous page"
                  title="Previous page"
                >
                  <ChevronLeft className="h-4 w-4 transition-transform duration-200 group-hover:-translate-x-0.5" />
                </button>

                {/* Numbered Page Buttons */}
                <div className="flex items-center gap-1">{renderPageNumbers()}</div>

                {/* Next Button (>) with cursor-pointer & micro-interactions */}
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => handlePageChange(page + 1)}
                  className={`group relative h-8 w-8 rounded-lg flex items-center justify-center border border-slate-200 transition-all duration-200 select-none ${
                    page >= totalPages
                      ? "opacity-30 cursor-not-allowed bg-slate-50 text-slate-400"
                      : "cursor-pointer bg-slate-50 text-slate-700 hover:text-blue-700 hover:bg-slate-100 hover:border-slate-300 "
                  }`}
                  aria-label="Next page"
                  title="Next page"
                >
                  <ChevronRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>

                {/* Page Size Selector */}
                <div className="relative ml-2">
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      handlePageChange(1);
                    }}
                    className="appearance-none bg-slate-50 border border-slate-200 rounded-lg pl-2 pr-6 py-1 text-xs text-slate-700 focus:outline-none cursor-pointer hover:bg-slate-100 transition-colors"
                  >
                    <option value={20} className="bg-white text-slate-900">20 / page</option>
                    <option value={50} className="bg-white text-slate-900">50 / page</option>
                    <option value={100} className="bg-white text-slate-900">100 / page</option>
                  </select>
                  <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 text-[9px]">
                    ▾
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Accidental Deletion Confirmation Modal */}
      {reportToDelete && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4   duration-200">
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-md space-y-4   duration-200"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-700">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">Delete Report?</h3>
                <p className="text-xs text-slate-600">
                  {reportToDelete.reportType.replace(/_/g, " ")} · {formatDateTime(reportToDelete.createdAt)}
                </p>
              </div>
            </div>

            <p className="text-sm text-slate-700 leading-relaxed">
              Are you sure you want to delete this report? This will permanently delete the report
              data and its generated PDF artifact from storage. This action cannot be undone.
            </p>

            {deleteError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-700">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReportToDelete(null)}
                disabled={isDeleting}
                className="border-slate-200 text-slate-700 hover:bg-slate-100 hover:text-blue-700"
              >
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
                className="bg-rose-600 hover:bg-rose-700 text-white font-medium"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="mr-2 h-3.5 w-3.5" />
                    Delete Report
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
