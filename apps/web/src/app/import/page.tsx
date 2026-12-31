"use client";

import { useState, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Loader2,
  Upload,
  ArrowLeft,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  FileText,
  Table2,
  Sparkles,
} from "lucide-react";
import {
  api,
  ColumnSchemaMetadata,
  DatasetSchemaMetadata,
  EditableColumnDataType,
  FormulaMetric,
} from "@/lib/api";
import { useRouter } from "next/navigation";

const EDITABLE_TYPES: EditableColumnDataType[] = [
  "String",
  "Integer",
  "Decimal",
  "Boolean",
  "Date",
  "DateTime",
];

const MISSING_TOKENS = new Set(["null", "n/a", "na", "none", "nil"]);

function isMissing(val: string | undefined): boolean {
  if (val === undefined || val === null) return true;
  const trimmed = val.trim();
  return trimmed.length === 0 || MISSING_TOKENS.has(trimmed.toLowerCase());
}

function isSampleCompatible(raw: string, targetType: EditableColumnDataType): boolean {
  if (isMissing(raw) || targetType === "String") return true;
  const v = raw.trim();
  const lower = v.toLowerCase();

  switch (targetType) {
    case "Integer":
      return /^[+-]?(0|[1-9][0-9]*)$/.test(v) && v.replace(/^[+-]/, "").length <= 15;
    case "Decimal":
      return /^[+-]?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(v) && v.replace(/^[+-]|\./g, "").length <= 15;
    case "Boolean":
      return lower === "true" || lower === "false" || lower === "yes" || lower === "no";
    case "Date":
      return /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(v) || /^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}$/.test(v) || /^\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}$/.test(v);
    case "DateTime":
      return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/.test(v);
    default:
      return true;
  }
}

export default function ImportPage() {
  const router = useRouter();
  const [step, setStep] = useState<"upload" | "schema">("upload");
  const [isLoading, setIsLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [datasetName, setDatasetName] = useState("");
  const [datasetId, setDatasetId] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [rowCount, setRowCount] = useState(0);
  const [schema, setSchema] = useState<DatasetSchemaMetadata | null>(null);
  const [sampleRows, setSampleRows] = useState<Record<string, string>[]>([]);
  const [overrides, setOverrides] = useState<Record<string, EditableColumnDataType>>({});
  const [serverWarnings, setServerWarnings] = useState<string[]>([]);

  // Phase 4 calculated metrics state
  const [formulas, setFormulas] = useState<FormulaMetric[]>([]);
  const [formulaName, setFormulaName] = useState("");
  const [formulaExpr, setFormulaExpr] = useState("");
  const [editingFormulaId, setEditingFormulaId] = useState<string | null>(null);
  const [formulaError, setFormulaError] = useState<string | null>(null);
  const [formulaPreview, setFormulaPreview] = useState<{
    orderedMetrics: Array<{ id: string; name: string; headerKey: string }>;
    sampleRows: Record<string, string>[];
    errors: Array<{ reason?: string }>;
  } | null>(null);
  const [isSavingFormula, setIsSavingFormula] = useState(false);

  // Phase 3 report customization (sensible defaults)
  const [reportTitle, setReportTitle] = useState("");
  const [previewRowLimit, setPreviewRowLimit] = useState(25);
  const [includeCharts, setIncludeCharts] = useState(true);
  const [selectedColumnIds, setSelectedColumnIds] = useState<string[]>([]);
  const [includeStats, setIncludeStats] = useState({
    numeric: true,
    categorical: true,
    date: true,
  });
  const [sections, setSections] = useState({
    executiveOverview: true,
    schemaOverview: true,
    statisticalSummary: true,
    visualAnalytics: true,
    dataPreview: true,
    processingSummary: true,
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile(file);
    setError(null);
    if (!datasetName) {
      setDatasetName(file.name.replace(/\.csv$/i, ""));
    }
  };

  const handleUploadAndInspect = async () => {
    if (!selectedFile) {
      setError("Please select a CSV file");
      return;
    }

    setIsLoading(true);
    setError(null);
    setServerWarnings([]);

    try {
      const name = datasetName.trim() || selectedFile.name.replace(/\.csv$/i, "");
      const result = await api.uploadCSVFile(selectedFile, {
        name,
        generateReport: false,
      });

      setDatasetId(result.dataset.id);
      setFileName(result.dataset.sourceFileName || selectedFile.name);
      setRowCount(result.summary.totalRows);
      setSchema(result.schema);
      setSampleRows(result.summary.sampleRows || []);
      setOverrides({});
      setReportTitle(`${name} — Analytics Report`);
      setSelectedColumnIds((result.schema?.columns || []).map((c: ColumnSchemaMetadata) => c.id));
      setStep("schema");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to upload and inspect CSV file");
    } finally {
      setIsLoading(false);
    }
  };

  const columnWarnings = useMemo(() => {
    const map: Record<string, string> = {};
    if (!schema) return map;

    for (const col of schema.columns) {
      const target = overrides[col.id];
      if (!target) continue;
      let badCount = 0;
      for (const sample of col.sampleValues) {
        if (!isSampleCompatible(sample, target)) badCount++;
      }
      if (badCount > 0) {
        map[col.id] = `${badCount} of ${col.sampleValues.length} sample value(s) do not match ${target}`;
      }
    }
    return map;
  }, [schema, overrides]);

  const handleTypeChange = (col: ColumnSchemaMetadata, newType: EditableColumnDataType) => {
    setServerWarnings([]);
    setOverrides((prev) => ({
      ...prev,
      [col.id]: newType,
    }));
  };

  const handleSaveFormula = async () => {
    if (!datasetId) return;
    if (!formulaName.trim() || !formulaExpr.trim()) {
      setFormulaError("Metric name and formula expression are required");
      return;
    }
    setIsSavingFormula(true);
    setFormulaError(null);
    try {
      const res = editingFormulaId
        ? await api.updateFormula(datasetId, editingFormulaId, { name: formulaName.trim(), expression: formulaExpr.trim() })
        : await api.createFormula(datasetId, { name: formulaName.trim(), expression: formulaExpr.trim() });
      setFormulas(res.formulas || []);
      setFormulaName("");
      setFormulaExpr("");
      setEditingFormulaId(null);
      const preview = await api.previewFormulas(datasetId, res.formulas, 5);
      setFormulaPreview(preview);
    } catch (err: unknown) {
      setFormulaError(err instanceof Error ? err.message : "Invalid formula");
    } finally {
      setIsSavingFormula(false);
    }
  };

  const handleDeleteFormula = async (formulaId: string) => {
    if (!datasetId) return;
    setFormulaError(null);
    try {
      const res = await api.deleteFormula(datasetId, formulaId);
      setFormulas(res.formulas || []);
      if (editingFormulaId === formulaId) {
        setEditingFormulaId(null);
        setFormulaName("");
        setFormulaExpr("");
      }
      if ((res.formulas || []).length > 0) {
        const preview = await api.previewFormulas(datasetId, res.formulas, 5);
        setFormulaPreview(preview);
      } else {
        setFormulaPreview(null);
      }
    } catch (err: unknown) {
      setFormulaError(err instanceof Error ? err.message : "Could not delete metric");
    }
  };

  const handleSaveAndGenerate = async () => {
    if (!datasetId || !schema) return;

    setIsGenerating(true);
    setError(null);

    try {
      const hasChanges = Object.keys(overrides).length > 0;
      if (hasChanges) {
        const updateRes = await api.updateDatasetSchema(datasetId, overrides);
        setSchema(updateRes.schema);
        if (Array.isArray(updateRes.warnings) && updateRes.warnings.length > 0) {
          setServerWarnings((updateRes.warnings as Array<{ message: string }>).map((w) => w.message));
        }
      }

      const reportRes = await api.createReport(
        {
          reportType: "CSV_REPORT",
          datasetId,
          config: {
            title: reportTitle.trim() || undefined,
            selectedColumnIds: selectedColumnIds.length > 0 ? selectedColumnIds : undefined,
            includeStats,
            includeCharts,
            previewRows: previewRowLimit,
            formulas: formulas.length > 0 ? formulas : undefined,
            sections,
          },
        },
        `csv-${datasetId}-${Date.now()}`
      );

      if (reportRes.jobId) {
        router.push(`/reports/${reportRes.jobId}`);
      } else {
        router.push("/reports");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save schema or start report generation");
    } finally {
      setIsGenerating(false);
    }
  };

  const getTypeBadgeVariant = (status: ColumnSchemaMetadata["status"]) => {
    switch (status) {
      case "OVERRIDDEN":
        return "default";
      case "AMBIGUOUS":
        return "warning";
      case "EMPTY":
        return "secondary";
      default:
        return "success";
    }
  };

  const totalWarnings = Object.keys(columnWarnings).length;
  const effectiveStatus = Object.keys(overrides).length > 0 ? "OVERRIDDEN" : schema?.status || "DETECTED";

  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-900 p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => (step === "schema" ? setStep("upload") : router.push("/"))}
            className="text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {step === "schema" ? "Upload Another File" : "Back to Dashboard"}
          </Button>
          <h1 className="text-3xl font-bold text-white">
            {step === "upload" ? "Upload CSV" : "Schema Inspection"}
          </h1>
        </div>

        {error && (
          <div className="p-4 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 flex items-center gap-3">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {step === "upload" && (
          <Card className="bg-zinc-900/50 border-zinc-800 backdrop-blur-xl max-w-4xl">
            <CardHeader>
              <CardTitle className="text-white">Upload Any CSV File</CardTitle>
              <CardDescription className="text-zinc-400">
                ReportFlow automatically detects column headers and infers data types so you can inspect and override them before generating your PDF report.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="border-2 border-dashed border-zinc-700 rounded-lg p-8 text-center hover:border-zinc-600 transition-colors">
                <Upload className="w-12 h-12 text-zinc-500 mx-auto mb-4" />
                <Input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="max-w-xs mx-auto"
                />
                {selectedFile && (
                  <div className="mt-4 text-sm text-green-400 flex items-center justify-center gap-2">
                    <CheckCircle className="h-4 w-4" />
                    <span>
                      {selectedFile.name} ({(selectedFile.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label className="text-zinc-300">Report / Dataset Name</Label>
                <Input
                  value={datasetName}
                  onChange={(e) => setDatasetName(e.target.value)}
                  placeholder="e.g., Employee Directory"
                  className="bg-zinc-800/50 border-zinc-700 text-white placeholder:text-zinc-500"
                />
              </div>

              <div className="bg-zinc-800/50 rounded-lg p-4 text-sm text-zinc-400 space-y-1">
                <p className="font-medium text-zinc-300 mb-1 flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-blue-400" />
                  Automatic schema detection
                </p>
                <p>
                  Any valid CSV with arbitrary column names is accepted. Data types (String, Integer, Decimal, Boolean, Date, DateTime) are inferred conservatively from actual values without modifying your original CSV data.
                </p>
              </div>

              <Button
                onClick={handleUploadAndInspect}
                disabled={!selectedFile || isLoading}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading &amp; Detecting Schema...
                  </>
                ) : (
                  "Upload & Inspect Schema"
                )}
              </Button>
            </CardContent>
          </Card>
        )}

        {step === "schema" && schema && (
          <>
            {/* Dataset Overview */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Card className="bg-zinc-900/50 border-zinc-800">
                <CardContent className="p-4">
                  <p className="text-xs text-zinc-400 mb-1">Filename</p>
                  <p className="text-sm font-semibold text-white truncate" title={fileName}>
                    {fileName}
                  </p>
                </CardContent>
              </Card>
              <Card className="bg-zinc-900/50 border-zinc-800">
                <CardContent className="p-4">
                  <p className="text-xs text-zinc-400 mb-1">Total Columns</p>
                  <p className="text-xl font-bold text-white">{schema.columns.length.toLocaleString()}</p>
                </CardContent>
              </Card>
              <Card className="bg-zinc-900/50 border-zinc-800">
                <CardContent className="p-4">
                  <p className="text-xs text-zinc-400 mb-1">Total Records</p>
                  <p className="text-xl font-bold text-white">{rowCount.toLocaleString()}</p>
                </CardContent>
              </Card>
              <Card className="bg-zinc-900/50 border-zinc-800">
                <CardContent className="p-4">
                  <p className="text-xs text-zinc-400 mb-1">Schema Status</p>
                  <Badge variant={effectiveStatus === "OVERRIDDEN" ? "default" : "success"}>
                    {effectiveStatus}
                  </Badge>
                </CardContent>
              </Card>
            </div>

            {(totalWarnings > 0 || serverWarnings.length > 0) && (
              <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 space-y-1 text-sm">
                <div className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Type compatibility warnings</span>
                </div>
                <p className="text-xs text-amber-200/80">
                  Original CSV values are preserved and will not be overwritten. Incompatible values will be recorded during report processing.
                </p>
              </div>
            )}

            {/* Column Inspection Table */}
            <Card className="bg-zinc-900/50 border-zinc-800 backdrop-blur-xl">
              <CardHeader>
                <CardTitle className="text-white flex items-center gap-2">
                  <FileText className="h-5 w-5 text-blue-400" />
                  Detected Columns &amp; Types
                </CardTitle>
                <CardDescription className="text-zinc-400">
                  Review automatically inferred types from {schema.sampledRows.toLocaleString()} sampled row(s). Override any column type below before generating the report.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-800 text-zinc-400 text-left">
                        <th className="py-2.5 px-3 font-medium">Column Name</th>
                        <th className="py-2.5 px-3 font-medium">Detected Type</th>
                        <th className="py-2.5 px-3 font-medium">Selected Type</th>
                        <th className="py-2.5 px-3 font-medium text-right">Non-Empty</th>
                        <th className="py-2.5 px-3 font-medium text-right">Missing</th>
                        <th className="py-2.5 px-3 font-medium">Sample Values</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {schema.columns.map((col) => {
                        const selectedValue = (overrides[col.id] ||
                          (col.selectedType === "Unknown" ? "String" : col.selectedType)) as EditableColumnDataType;
                        const warning = columnWarnings[col.id];
                        const isOverridden = Boolean(overrides[col.id] && overrides[col.id] !== col.detectedType);

                        return (
                          <tr key={col.id} className="align-top hover:bg-white/[0.02]">
                            <td className="py-3 px-3 font-medium text-white whitespace-nowrap">
                              {col.originalName || <span className="italic text-zinc-500">(empty)</span>}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <Badge variant={getTypeBadgeVariant(isOverridden ? "OVERRIDDEN" : col.status)}>
                                {col.detectedType}
                              </Badge>
                              {col.status === "AMBIGUOUS" && (
                                <p className="text-[11px] text-amber-400 mt-1">
                                  Mixed ({Math.round(col.confidence * 100)}%)
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <select
                                value={selectedValue}
                                onChange={(e) => handleTypeChange(col, e.target.value as EditableColumnDataType)}
                                aria-label={`Type for ${col.originalName}`}
                                className="bg-zinc-800 border border-zinc-700 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                              >
                                {EDITABLE_TYPES.map((t) => (
                                  <option key={t} value={t} className="bg-zinc-900 text-white">
                                    {t}
                                  </option>
                                ))}
                              </select>
                              {warning && (
                                <p className="text-[11px] text-amber-400 mt-1 max-w-[220px] whitespace-normal">
                                  {warning}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right text-zinc-300 tabular-nums">
                              {col.nonEmptyCount.toLocaleString()}
                            </td>
                            <td className="py-3 px-3 text-right text-zinc-300 tabular-nums">
                              {col.missingCount.toLocaleString()}
                            </td>
                            <td className="py-3 px-3 text-xs text-zinc-400 max-w-xs">
                              {col.sampleValues.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {col.sampleValues.slice(0, 4).map((val, idx) => (
                                    <span
                                      key={idx}
                                      className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/70 truncate max-w-[160px]"
                                      title={val}
                                    >
                                      {val}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="italic text-zinc-500">No non-empty values</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            {/* Sample Data Preview */}
            <Card className="bg-zinc-900/50 border-zinc-800 backdrop-blur-xl">
              <CardHeader>
                <CardTitle className="text-white flex items-center gap-2">
                  <Table2 className="h-5 w-5 text-blue-400" />
                  Dataset Preview
                </CardTitle>
                <CardDescription className="text-zinc-400">
                  Showing first {sampleRows.length} of {rowCount.toLocaleString()} actual record(s).
                </CardDescription>
              </CardHeader>
              <CardContent>
                {sampleRows.length === 0 ? (
                  <p className="text-sm text-zinc-500 italic py-4">No data rows found in this CSV file.</p>
                ) : (
                  <div className="overflow-x-auto border border-zinc-800 rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-zinc-800/80 border-b border-zinc-700 text-zinc-200 text-left">
                          {schema.columns.map((col) => (
                            <th key={col.id} className="py-2 px-3 font-medium whitespace-nowrap">
                              {col.originalName || col.headerKey}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {sampleRows.map((row, rowIdx) => (
                          <tr key={rowIdx} className="hover:bg-white/[0.02]">
                            {schema.columns.map((col) => {
                              const cellVal = row[col.headerKey];
                              return (
                                <td
                                  key={col.id}
                                  className="py-2 px-3 text-zinc-300 whitespace-nowrap max-w-[260px] truncate"
                                  title={cellVal || ""}
                                >
                                  {cellVal !== undefined && cellVal !== "" ? (
                                    cellVal
                                  ) : (
                                    <span className="italic text-zinc-600">empty</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Calculated Metrics / Formula Editor (Phase 4) */}
            <Card className="bg-zinc-900/50 border-zinc-800 backdrop-blur-xl">
              <CardHeader>
                <CardTitle className="text-white text-base">Calculated Metrics (Optional)</CardTitle>
                <CardDescription className="text-zinc-400">
                  Define custom formulas using your CSV columns or previous metrics. Supports +, -, *, /, %, parentheses, comparisons, IF(), ABS(), ROUND(), MIN(), MAX(), SUM().
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {formulaError && (
                  <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{formulaError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label className="text-zinc-300 text-xs">Metric Name</Label>
                    <Input
                      value={formulaName}
                      onChange={(e) => setFormulaName(e.target.value)}
                      placeholder="e.g., revenue"
                      className="bg-zinc-800/50 border-zinc-700 text-white"
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-zinc-300 text-xs">Formula Expression</Label>
                    <Input
                      value={formulaExpr}
                      onChange={(e) => setFormulaExpr(e.target.value)}
                      placeholder="e.g., [price] * [quantity]"
                      className="bg-zinc-800/50 border-zinc-700 text-white font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] text-zinc-400">Click to insert column or metric reference:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {schema.columns.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setFormulaExpr((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}[${col.headerKey}]`)}
                        className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] text-zinc-200 font-mono"
                      >
                        [{col.headerKey}]
                      </button>
                    ))}
                    {formulas.map((fm) => (
                      <button
                        key={fm.id}
                        type="button"
                        onClick={() => setFormulaExpr((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${fm.name}`)}
                        className="px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-[11px] text-blue-300 font-mono"
                      >
                        {fm.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSaveFormula}
                    disabled={isSavingFormula}
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    {isSavingFormula ? (
                      <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Validating...</>
                    ) : editingFormulaId ? (
                      "Update Metric"
                    ) : (
                      "Add Calculated Metric"
                    )}
                  </Button>
                  {editingFormulaId && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingFormulaId(null);
                        setFormulaName("");
                        setFormulaExpr("");
                        setFormulaError(null);
                      }}
                      className="border-zinc-700 text-zinc-300"
                    >
                      Cancel Edit
                    </Button>
                  )}
                </div>

                {formulas.length > 0 && (
                  <div className="space-y-3 pt-2 border-t border-zinc-800">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-zinc-800 text-zinc-400 text-left">
                            <th className="py-1.5 px-2">Metric</th>
                            <th className="py-1.5 px-2">Formula</th>
                            <th className="py-1.5 px-2">Result Type</th>
                            <th className="py-1.5 px-2 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/60">
                          {formulas.map((fm) => (
                            <tr key={fm.id}>
                              <td className="py-2 px-2 font-medium text-blue-300">{fm.name}</td>
                              <td className="py-2 px-2 font-mono text-zinc-300">{fm.expression}</td>
                              <td className="py-2 px-2">
                                <Badge variant="success">{fm.resultType || "Decimal"}</Badge>
                              </td>
                              <td className="py-2 px-2 text-right space-x-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingFormulaId(fm.id);
                                    setFormulaName(fm.name);
                                    setFormulaExpr(fm.expression);
                                  }}
                                  className="text-zinc-300 hover:text-white underline"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFormula(fm.id)}
                                  className="text-red-400 hover:text-red-300 underline"
                                >
                                  Delete
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {formulaPreview && formulaPreview.sampleRows.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-zinc-300">
                          Sample Calculated Values ({formulaPreview.sampleRows.length} rows)
                          {formulaPreview.errors.length > 0 && (
                            <span className="text-amber-400 ml-2">
                              ({formulaPreview.errors.length} row error(s))
                            </span>
                          )}
                        </p>
                        <div className="overflow-x-auto border border-zinc-800 rounded-md">
                          <table className="w-full text-[11px]">
                            <thead>
                              <tr className="bg-zinc-800/80 text-zinc-300 text-left">
                                {formulaPreview.orderedMetrics.map((m) => (
                                  <th key={m.id} className="py-1.5 px-2 font-medium">{m.name}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-800/60">
                              {formulaPreview.sampleRows.map((r, i) => (
                                <tr key={i}>
                                  {formulaPreview.orderedMetrics.map((m) => (
                                    <td key={m.id} className="py-1.5 px-2 font-mono text-zinc-200">
                                      {r[m.headerKey] !== "" ? r[m.headerKey] : <span className="text-zinc-500 italic">null</span>}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Report Customization (Phase 3) */}
            <Card className="bg-zinc-900/50 border-zinc-800 backdrop-blur-xl">
              <CardHeader>
                <CardTitle className="text-white text-base">Report Customization</CardTitle>
                <CardDescription className="text-zinc-400">
                  Optional settings for your generated PDF report. Defaults produce a complete analytics report.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2 space-y-1.5">
                    <Label className="text-zinc-300 text-xs">Report Title</Label>
                    <Input
                      value={reportTitle}
                      onChange={(e) => setReportTitle(e.target.value)}
                      placeholder="Analytics Report"
                      className="bg-zinc-800/50 border-zinc-700 text-white"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-zinc-300 text-xs">Data Preview Rows</Label>
                    <select
                      value={previewRowLimit}
                      onChange={(e) => setPreviewRowLimit(Number(e.target.value))}
                      className="w-full h-10 bg-zinc-800 border border-zinc-700 rounded-md px-3 text-sm text-white"
                    >
                      <option value={10}>10 rows</option>
                      <option value={25}>25 rows</option>
                      <option value={50}>50 rows</option>
                      <option value={100}>100 rows</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-2">
                    <p className="font-medium text-zinc-300">Report Sections</p>
                    <div className="grid grid-cols-2 gap-2 text-zinc-300">
                      {[
                        ["executiveOverview", "Executive Overview"],
                        ["schemaOverview", "Schema Overview"],
                        ["statisticalSummary", "Statistics"],
                        ["visualAnalytics", "Visual Charts"],
                        ["dataPreview", "Data Preview"],
                        ["processingSummary", "Processing Summary"],
                      ].map(([key, label]) => (
                        <label key={key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sections[key as keyof typeof sections]}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSections((prev) => ({ ...prev, [key]: checked }));
                              if (key === "visualAnalytics") setIncludeCharts(checked);
                            }}
                            className="rounded border-zinc-600 bg-zinc-800"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="font-medium text-zinc-300">Statistics to Include</p>
                    <div className="flex flex-wrap gap-4 text-zinc-300">
                      {[
                        ["numeric", "Numeric"],
                        ["categorical", "Categorical"],
                        ["date", "Date / DateTime"],
                      ].map(([key, label]) => (
                        <label key={key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeStats[key as keyof typeof includeStats]}
                            onChange={(e) =>
                              setIncludeStats((prev) => ({ ...prev, [key]: e.target.checked }))
                            }
                            className="rounded border-zinc-600 bg-zinc-800"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="font-medium text-zinc-300 text-xs">Included Columns ({selectedColumnIds.length}/{schema.columns.length})</p>
                  <div className="flex flex-wrap gap-2">
                    {schema.columns.map((col) => {
                      const active = selectedColumnIds.includes(col.id);
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() => {
                            setSelectedColumnIds((prev) =>
                              active
                                ? prev.length > 1
                                  ? prev.filter((id) => id !== col.id)
                                  : prev
                                : [...prev, col.id]
                            );
                          }}
                          className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                            active
                              ? "bg-blue-600/20 border-blue-500/50 text-blue-300"
                              : "bg-zinc-800/50 border-zinc-700 text-zinc-500"
                          }`}
                        >
                          {col.originalName || col.headerKey}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="flex flex-col sm:flex-row gap-3 justify-end">
              <Button
                variant="outline"
                onClick={() => setStep("upload")}
                className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
              >
                Upload Different CSV
              </Button>
              <Button
                onClick={handleSaveAndGenerate}
                disabled={isGenerating}
                className="bg-blue-600 hover:bg-blue-700 text-white"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving Schema &amp; Queuing PDF...
                  </>
                ) : (
                  "Save Schema & Generate PDF Report"
                )}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
