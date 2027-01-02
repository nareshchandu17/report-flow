"use client";

import { useEffect, useState, useRef, useCallback, Suspense } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { api, ApiError, ReportJob } from "@/lib/api";
import Link from "next/link";
import styles from "../workspace.module.css";
import {
  RefreshCw,
  FileText,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  AlertCircle,
  Loader2,
  Search,
  MoreHorizontal,
  Trash2,
  Calendar,
  AlertTriangle,
  X,
  Clock,
  Plus,
  ArrowUpRight,
} from "lucide-react";

export default function ReportsPage() {
  return (
    <Suspense
      fallback={
        <div className={styles.workspace}>
          <div className="h-16 border-b border-[#D8D6CE] animate-pulse bg-[#EAE8E2]/50" />
          <div className="h-64 border border-[#D8D6CE] animate-pulse bg-[#FAF9F6]" />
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

  const hasActiveFilters = Boolean(
    search.trim() || statusFilter !== "ALL" || fromDate || toDate
  );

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
        toDate: toDate || undefined,
      });

      setReports(res.data || []);
      setTotal(res.total ?? (res.data ? res.data.length : 0));
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        await api.logout();
        router.replace("/");
      } else {
        setLoadError(
          err instanceof TypeError
            ? "Cannot reach the report service. Check that the API is running, then retry."
            : "Could not load reports history. Try refreshing the list."
        );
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

  const handleResetFilters = () => {
    setSearch("");
    setStatusFilter("ALL");
    setFromDate("");
    setToDate("");
    resetPageToFirst();
  };

  const handleDeleteConfirm = async () => {
    if (!reportToDelete) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteReport(reportToDelete.id);
      setReportToDelete(null);
      await fetchReports();
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete report");
    } finally {
      setIsDeleting(false);
    }
  };

  // Monochrome + Cobalt Status Tags
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "COMPLETED":
        return (
          <span className={`${styles.statusTag} ${styles.statusCompleted}`}>
            <span className="h-1.5 w-1.5 bg-[#0A0A0C]" aria-hidden="true" />
            COMPLETED
          </span>
        );
      case "PROCESSING":
        return (
          <span className={`${styles.statusTag} ${styles.statusProcessing}`}>
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            PROCESSING
          </span>
        );
      case "FAILED":
        return (
          <span className={`${styles.statusTag} ${styles.statusFailed}`}>
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            FAILED
          </span>
        );
      case "QUEUED":
      default:
        return (
          <span className={`${styles.statusTag} ${styles.statusQueued}`}>
            <Clock className="h-3 w-3" aria-hidden="true" />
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
      year: "numeric",
    });
    const timeFormatted = d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    return `${dateFormatted} · ${timeFormatted}`;
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const renderPageNumbers = () => {
    const pages: (number | string)[] = [];
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else if (page <= 3) {
      pages.push(1, 2, 3, "...", totalPages);
    } else if (page >= totalPages - 2) {
      pages.push(1, "...", totalPages - 2, totalPages - 1, totalPages);
    } else {
      pages.push(1, "...", page, "...", totalPages);
    }

    return pages.map((p, idx) => {
      if (p === "...") {
        return (
          <span
            key={`ellipsis-${idx}`}
            className="px-1.5 py-1 text-xs text-[#8A8A8E] select-none"
            style={{ fontFamily: "var(--font-mono)" }}
          >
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
          className={`h-8 min-w-[32px] px-2 rounded-[2px] border text-xs font-medium select-none transition-colors ${
            isActive
              ? "border-[#0A0A0C] bg-[#0A0A0C] text-[#F5F4F0] cursor-default"
              : "border-[#D8D6CE] bg-transparent text-[#5C5C60] hover:border-[#0A0A0C] hover:text-[#0A0A0C] cursor-pointer"
          }`}
          style={{ fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}
          aria-label={`Go to page ${pageNum}`}
          aria-current={isActive ? "page" : undefined}
        >
          {pageNum}
        </button>
      );
    });
  };

  // Hide the filter toolbar completely on a fresh empty archive with no active filters
  const showToolbar = loading ? false : total > 0 || hasActiveFilters;

  return (
    <div className={styles.workspace}>
      {/* Header */}
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>ARCHIVE</span>
          <h1>Reports History</h1>
          <p>Inspect queued jobs, review run status, and download generated PDFs.</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={fetchReports}
            disabled={loading}
            className={styles.iconBtn}
            aria-label="Refresh reports"
            title="Refresh reports"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          <Link href="/builder" className={styles.primaryCta}>
            <Plus className="h-4 w-4" />
            <span>New Report</span>
          </Link>
        </div>
      </div>

      {/* Filter Toolbar (only shown when reports exist or filters are active) */}
      {showToolbar && (
        <div className={styles.filters}>
          <div className={styles.filterSearch}>
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#5C5C60]" />
            <input
              type="text"
              placeholder="Search by report type or dataset..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearchChange("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#5C5C60] hover:text-[#0A0A0C] cursor-pointer"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className={styles.filterControls}>
            {/* Status Dropdown */}
            <div className={styles.selectWrap}>
              <select
                value={statusFilter}
                onChange={(e) => handleStatusChange(e.target.value)}
                aria-label="Filter by status"
              >
                <option value="ALL">All statuses</option>
                <option value="COMPLETED">Completed</option>
                <option value="PROCESSING">Processing</option>
                <option value="QUEUED">Queued</option>
                <option value="FAILED">Failed</option>
              </select>
              <ChevronDown className={`${styles.selectChevron} h-3.5 w-3.5`} />
            </div>

            {/* Date Range Popover */}
            <div className="relative" ref={datePickerRef}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowDatePicker((v) => !v);
                }}
                className={`${styles.dateFilterBtn} ${
                  fromDate || toDate ? styles.dateFilterActive : ""
                }`}
              >
                <Calendar className="h-3.5 w-3.5 opacity-70" />
                <span>
                  {fromDate || toDate
                    ? `${fromDate || "Start"} → ${toDate || "End"}`
                    : "Date range"}
                </span>
                <ChevronDown className="h-3.5 w-3.5 opacity-70" />
              </button>

              {showDatePicker && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-1.5 z-50 w-72 border border-[#D8D6CE] bg-[#FAF9F6] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-[#D8D6CE]">
                    <span
                      className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#0A0A0C]"
                      style={{ fontFamily: "var(--font-mono)" }}
                    >
                      Date Range
                    </span>
                    {(fromDate || toDate) && (
                      <button
                        type="button"
                        onClick={handleClearDateFilter}
                        className="text-[11px] font-medium text-[#0047FF] hover:underline cursor-pointer"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        CLEAR
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <label
                        className="block mb-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[#5C5C60]"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        From
                      </label>
                      <input
                        type="date"
                        value={fromDate}
                        onChange={(e) => {
                          setFromDate(e.target.value);
                          resetPageToFirst();
                        }}
                        className="w-full h-9 rounded-[2px] border border-[#D8D6CE] bg-[#F5F4F0] px-2.5 text-xs text-[#0A0A0C] focus:outline-none focus:border-[#0A0A0C]"
                      />
                    </div>
                    <div>
                      <label
                        className="block mb-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[#5C5C60]"
                        style={{ fontFamily: "var(--font-mono)" }}
                      >
                        To
                      </label>
                      <input
                        type="date"
                        value={toDate}
                        onChange={(e) => {
                          setToDate(e.target.value);
                          resetPageToFirst();
                        }}
                        className="w-full h-9 rounded-[2px] border border-[#D8D6CE] bg-[#F5F4F0] px-2.5 text-xs text-[#0A0A0C] focus:outline-none focus:border-[#0A0A0C]"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => setShowDatePicker(false)}
                      className="h-8 rounded-[2px] bg-[#0A0A0C] px-3.5 text-xs font-medium text-[#F5F4F0] hover:bg-[#0047FF] transition-colors cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Sort Dropdown */}
            <div className={styles.selectWrap}>
              <select
                value={sortOrder}
                onChange={(e) => handleSortChange(e.target.value as "newest" | "oldest")}
                aria-label="Sort reports"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
              <ChevronDown className={`${styles.selectChevron} h-3.5 w-3.5`} />
            </div>
          </div>
        </div>
      )}

      {/* Load Error */}
      {loadError && (
        <div role="alert" className={styles.loadError}>
          {loadError}
          <button type="button" onClick={fetchReports}>
            Retry
          </button>
        </div>
      )}

      {/* Reports Archive Table */}
      <div className={styles.reportList}>
        {/* Always show muted architectural table header so structure is clear even when empty */}
        <div className={styles.tableHead} aria-hidden="true">
          <span>Job ID</span>
          <span>Report</span>
          <span>Dataset</span>
          <span>Status</span>
          <span>Created</span>
          <span className="text-right">PDF</span>
        </div>

        {loading ? (
          <div className="divide-y divide-[#D8D6CE]" role="status" aria-label="Loading reports">
            {Array.from({ length: 4 }, (_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between px-5 py-4 animate-pulse"
              >
                <div className="space-y-2">
                  <div className="h-3.5 w-44 bg-[#EAE8E2]" />
                  <div className="h-3 w-28 bg-[#EAE8E2]" />
                </div>
                <div className="h-6 w-24 bg-[#EAE8E2]" />
              </div>
            ))}
          </div>
        ) : reports.length === 0 ? (
          <div className="px-6 py-14 text-center flex flex-col items-center">
            <div className="w-11 h-11 border border-[#D8D6CE] bg-[#F5F4F0] flex items-center justify-center mb-4">
              <FileText className="h-5 w-5 text-[#5C5C60]" />
            </div>
            <p
              className="text-[#0A0A0C] font-medium text-[18px] tracking-[-0.02em]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {hasActiveFilters ? "No matching reports" : "No reports generated yet"}
            </p>
            <p className="text-[13px] text-[#5C5C60] mt-1.5 max-w-sm leading-relaxed">
              {hasActiveFilters
                ? "No reports match your active search or filters. Clear them to view the full archive."
                : "Create a report layout in the builder or upload a CSV dataset on the dashboard to queue your first PDF."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className={styles.secondaryCta}
                >
                  Reset all filters
                </button>
              ) : (
                <>
                  <Link href="/builder" className={styles.primaryCta}>
                    <Plus className="h-4 w-4" />
                    <span>Open Builder</span>
                  </Link>
                  <Link href="/dashboard" className={styles.secondaryCta}>
                    <span>Go to Dashboard</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-[#5C5C60]" />
                  </Link>
                </>
              )}
            </div>
          </div>
        ) : (
          <div>
            {reports.map((report) => (
              <div key={report.id} className={styles.reportRow}>
                {/* Job ID */}
                <span className={styles.reportJobId} title={report.id}>
                  #{report.id.slice(0, 8)}
                </span>

                {/* Report Type */}
                <div className={styles.reportName}>
                  <Link
                    href={`/reports/${report.id}`}
                    className="block truncate text-[13px] font-medium text-[#0A0A0C]"
                  >
                    {report.reportType
                      .toLowerCase()
                      .replace(/_/g, " ")
                      .replace(/^./, (c) => c.toUpperCase())}
                  </Link>
                  {report.status === "FAILED" && report.errorMessage && (
                    <span
                      className="block truncate text-[11px] text-[#5C5C60] mt-0.5"
                      title={report.errorMessage}
                    >
                      {report.errorMessage}
                    </span>
                  )}
                </div>

                {/* Dataset */}
                <span className={styles.reportDataset} title={report.dataset?.name || ""}>
                  {report.dataset?.name || "—"}
                </span>

                {/* Status */}
                <div>{getStatusBadge(report.status)}</div>

                {/* Created */}
                <time className={styles.reportDate} dateTime={report.createdAt}>
                  {formatDateTime(report.createdAt)}
                </time>

                {/* Actions */}
                <div
                  className="flex items-center justify-end gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuId(openMenuId === report.id ? null : report.id);
                      }}
                      className="h-8 w-8 rounded-[2px] flex items-center justify-center text-[#5C5C60] hover:text-[#0A0A0C] hover:bg-[#EAE8E2] transition-colors cursor-pointer"
                      title="Actions"
                      aria-label="Actions menu"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>

                    {openMenuId === report.id && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-full mt-1 z-50 w-44 border border-[#D8D6CE] bg-[#FAF9F6] p-1"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuId(null);
                            router.push(`/reports/${report.id}`);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 text-xs text-[#0A0A0C] hover:bg-[#EAE8E2] transition-colors text-left cursor-pointer"
                        >
                          <FileText className="h-3.5 w-3.5 text-[#5C5C60]" />
                          View details
                        </button>
                        <div className="my-1 border-t border-[#D8D6CE]" />
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuId(null);
                            setReportToDelete(report);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 text-xs text-[#0A0A0C] hover:bg-[#EAE8E2] transition-colors text-left cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[#5C5C60]" />
                          Delete report
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => router.push(`/reports/${report.id}`)}
                    className="h-8 w-8 rounded-[2px] flex items-center justify-center text-[#5C5C60] hover:text-[#0047FF] transition-colors cursor-pointer"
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
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-5 py-3.5 border-t border-[#D8D6CE] bg-[#EAE8E2]/60">
            <div
              className="text-[11px] text-[#5C5C60]"
              style={{ fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums" }}
            >
              SHOWING{" "}
              <span className="font-semibold text-[#0A0A0C]">
                {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)}
              </span>{" "}
              OF <span className="font-semibold text-[#0A0A0C]">{total}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => handlePageChange(page - 1)}
                className="h-8 w-8 rounded-[2px] flex items-center justify-center border border-[#D8D6CE] text-[#0A0A0C] hover:border-[#0A0A0C] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="flex items-center gap-1">{renderPageNumbers()}</div>

              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => handlePageChange(page + 1)}
                className="h-8 w-8 rounded-[2px] flex items-center justify-center border border-[#D8D6CE] text-[#0A0A0C] hover:border-[#0A0A0C] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              <div className={`${styles.selectWrap} ml-2`}>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    handlePageChange(1);
                  }}
                  aria-label="Rows per page"
                  className="!h-8"
                >
                  <option value={20}>20 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>
                <ChevronDown className={`${styles.selectChevron} h-3.5 w-3.5`} />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Architectural Deletion Confirmation Modal */}
      {reportToDelete && (
        <div
          className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-[4px] flex items-center justify-center p-4"
          onClick={() => !isDeleting && setReportToDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] border border-[#D8D6CE] bg-[#FAF9F6] p-7 text-[#0A0A0C] space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 border border-[#D8D6CE] bg-[#EAE8E2] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-[#0A0A0C]" />
              </div>
              <div>
                <p
                  className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#5C5C60]"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  CONFIRM DELETION
                </p>
                <h3
                  className="mt-1 text-[20px] font-medium leading-tight tracking-[-0.02em] text-[#0A0A0C]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  Delete this report?
                </h3>
                <p
                  className="mt-1 text-[11px] text-[#5C5C60]"
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  #{reportToDelete.id.slice(0, 8)} · {formatDateTime(reportToDelete.createdAt)}
                </p>
              </div>
            </div>

            <p className="text-[13px] text-[#5C5C60] leading-relaxed">
              This permanently removes the report record and its generated PDF artifact from storage. This action cannot be undone.
            </p>

            {deleteError && (
              <div className="p-3 border border-[#0A0A0C] bg-[#EAE8E2] text-xs text-[#0A0A0C]">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 border-t border-[#D8D6CE] pt-4">
              <button
                type="button"
                onClick={() => setReportToDelete(null)}
                disabled={isDeleting}
                className={styles.secondaryCta}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
                className="inline-flex h-9 items-center gap-2 rounded-[2px] bg-[#0A0A0C] px-4 text-[13px] font-medium text-[#F5F4F0] hover:bg-[#0047FF] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Report
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
