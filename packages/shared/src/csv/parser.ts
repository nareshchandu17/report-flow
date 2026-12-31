import { Readable } from 'stream';
import { createReadStream } from 'fs';
import { CSV_LIMITS } from '../constants';
import {
  CsvParseSummary,
  DuplicateHeaderInfo,
  InvalidRowDetail,
} from '../types';

export class CsvValidationError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'CsvValidationError';
    this.code = code;
    this.details = details;
  }
}

export interface ParseCsvOptions {
  previewLimit?: number;
  maxRows?: number;
  maxColumns?: number;
  maxInvalidDetails?: number;
  allowHeaderOnly?: boolean;
  onRow?: (row: Record<string, string>, rowNumber: number, isValid: boolean) => void;
}

/**
 * Normalizes header names while preserving original names as faithfully as possible.
 * - Strips UTF-8 BOM from the first header (already stripped at stream start, doubled as safeguard).
 * - Replaces empty header names with `column_<1-based-index>`.
 * - Disambiguates duplicate headers deterministically (`col`, `col_2`, `col_3`, ...)
 *   so no column data is silently overwritten or lost.
 */
export function normalizeHeaders(rawHeaders: string[]): {
  headers: string[];
  originalHeaders: string[];
  duplicateHeaders: DuplicateHeaderInfo[];
} {
  const originalHeaders = rawHeaders.map((h, i) => {
    const cleaned = i === 0 ? h.replace(/^\uFEFF/, '') : h;
    return cleaned;
  });

  const used = new Set<string>();
  const duplicateHeaders: DuplicateHeaderInfo[] = [];
  const headers: string[] = [];

  for (let i = 0; i < originalHeaders.length; i++) {
    const raw = originalHeaders[i];
    const baseName = raw.length === 0 ? `column_${i + 1}` : raw;

    if (!used.has(baseName)) {
      used.add(baseName);
      headers.push(baseName);
    } else {
      let suffix = 2;
      let candidate = `${baseName}_${suffix}`;
      while (used.has(candidate)) {
        suffix++;
        candidate = `${baseName}_${suffix}`;
      }
      used.add(candidate);
      headers.push(candidate);
      duplicateHeaders.push({
        original: raw,
        renamedTo: candidate,
        index: i,
      });
    }
  }

  return { headers, originalHeaders, duplicateHeaders };
}

function isCompletelyEmptyRow(fields: string[]): boolean {
  return fields.length === 1 && fields[0] === '';
}

function buildRowObject(headers: string[], fields: string[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (let i = 0; i < headers.length; i++) {
    record[headers[i]] = i < fields.length ? fields[i] : '';
  }
  // Preserve any extra fields from rows wider than the header without silently discarding them
  if (fields.length > headers.length) {
    for (let i = headers.length; i < fields.length; i++) {
      record[`extra_${i + 1}`] = fields[i];
    }
  }
  return record;
}

function formatRawPreview(fields: string[], maxLen = 120): string {
  const joined = fields.join(',');
  return joined.length > maxLen ? `${joined.slice(0, maxLen)}…` : joined;
}

/**
 * Streaming RFC 4180 CSV parser.
 * - Does NOT buffer the entire file in memory.
 * - Supports UTF-8 BOM, quoted fields, escaped quotes (""), commas inside quotes,
 *   newlines inside quoted fields, CRLF / LF / CR line endings, empty cells.
 * - Preserves raw string values (no automatic type inference or formula execution).
 * - Tracks total, valid, and invalid rows without silently discarding data.
 * - Throws CsvValidationError on structurally malformed CSV (unclosed quotes,
 *   binary null bytes, empty file, too many columns, exceeding maxRows).
 */
export async function parseCsvStream(
  input: Readable,
  options: ParseCsvOptions = {}
): Promise<CsvParseSummary> {
  const previewLimit = options.previewLimit ?? CSV_LIMITS.PREVIEW_ROWS;
  const maxRows = options.maxRows ?? CSV_LIMITS.MAX_ROWS;
  const maxColumns = options.maxColumns ?? CSV_LIMITS.MAX_COLUMNS;
  const maxInvalidDetails = options.maxInvalidDetails ?? CSV_LIMITS.SAMPLE_INVALID_ROWS;

  let firstChunk = true;
  let inQuotes = false;
  let sawClosingQuote = false;
  let afterClosingQuoteGarbage = false;
  let pendingCR = false;

  let currentField = '';
  let currentRow: string[] = [];
  let lineNumber = 1;
  let recordStartLine = 1;

  let headers: string[] | null = null;
  let originalHeaders: string[] = [];
  let duplicateHeaders: DuplicateHeaderInfo[] = [];

  let totalRows = 0;
  let validRows = 0;
  let invalidRows = 0;
  let emptyLinesSkipped = 0;

  const sampleRows: Record<string, string>[] = [];
  const invalidRowDetails: InvalidRowDetail[] = [];

  const finalizeRow = () => {
    currentRow.push(currentField);
    currentField = '';

    const hasQuoteError = afterClosingQuoteGarbage;
    sawClosingQuote = false;
    afterClosingQuoteGarbage = false;

    if (isCompletelyEmptyRow(currentRow)) {
      currentRow = [];
      if (headers !== null) {
        emptyLinesSkipped++;
      }
      return;
    }

    const row = currentRow;
    currentRow = [];

    if (headers === null) {
      if (hasQuoteError) {
        throw new CsvValidationError(
          'MALFORMED_CSV',
          `Malformed quoted header at line ${recordStartLine}: unexpected characters after closing quote`
        );
      }
      if (row.length > maxColumns) {
        throw new CsvValidationError(
          'TOO_MANY_COLUMNS',
          `CSV has ${row.length} columns, exceeding maximum limit of ${maxColumns}`
        );
      }
      const normalized = normalizeHeaders(row);
      headers = normalized.headers;
      originalHeaders = normalized.originalHeaders;
      duplicateHeaders = normalized.duplicateHeaders;
      return;
    }

    totalRows++;
    if (totalRows > maxRows) {
      throw new CsvValidationError(
        'CSV_TOO_LARGE',
        `CSV exceeds maximum row limit of ${maxRows.toLocaleString()}`
      );
    }

    const expectedCount = headers.length;
    const isColumnMismatch = row.length !== expectedCount;
    const isValid = !hasQuoteError && !isColumnMismatch;

    if (isValid) {
      validRows++;
    } else {
      invalidRows++;
      if (invalidRowDetails.length < maxInvalidDetails) {
        const reasons: string[] = [];
        if (hasQuoteError) {
          reasons.push('Unexpected characters after closing quote');
        }
        if (isColumnMismatch) {
          reasons.push(`Expected ${expectedCount} column(s), found ${row.length}`);
        }
        invalidRowDetails.push({
          rowNumber: totalRows,
          lineNumber: recordStartLine,
          reason: reasons.join('; '),
          columnCount: row.length,
          expectedColumnCount: expectedCount,
          rawPreview: formatRawPreview(row),
        });
      }
    }

    const rowObject = buildRowObject(headers, row);
    if (sampleRows.length < previewLimit) {
      sampleRows.push(rowObject);
    }

    if (options.onRow) {
      options.onRow(rowObject, totalRows, isValid);
    }
  };

  for await (const rawChunk of input) {
    let chunk: string;
    if (Buffer.isBuffer(rawChunk)) {
      if (rawChunk.includes(0)) {
        throw new CsvValidationError(
          'INVALID_CSV_ENCODING',
          'File appears to contain binary data (null bytes detected)'
        );
      }
      chunk = rawChunk.toString('utf8');
    } else {
      chunk = String(rawChunk);
      if (chunk.includes('\0')) {
        throw new CsvValidationError(
          'INVALID_CSV_ENCODING',
          'File appears to contain binary data (null bytes detected)'
        );
      }
    }

    if (firstChunk) {
      firstChunk = false;
      if (chunk.charCodeAt(0) === 0xfeff) {
        chunk = chunk.slice(1);
      }
    }

    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];

      if (pendingCR) {
        pendingCR = false;
        if (ch === '\n') {
          continue;
        }
      }

      if (inQuotes) {
        if (ch === '"') {
          // Peek next char to check escaped quote ""
          if (i + 1 < chunk.length) {
            if (chunk[i + 1] === '"') {
              currentField += '"';
              i++;
            } else {
              inQuotes = false;
              sawClosingQuote = true;
            }
          } else {
            // End of chunk right after quote; wait for next chunk by deferring closing check.
            // Use a sentinel handled below via sawClosingQuote? Better: flip to a state.
            inQuotes = false;
            sawClosingQuote = true;
          }
        } else {
          if (ch === '\r') {
            pendingCR = true;
            lineNumber++;
          } else if (ch === '\n') {
            lineNumber++;
          }
          currentField += ch;
        }
        continue;
      }

      // Not in quotes
      if (sawClosingQuote) {
        if (ch === '"') {
          // Handles "" split across chunk boundary!
          currentField += '"';
          inQuotes = true;
          sawClosingQuote = false;
          continue;
        }
        if (ch === ',') {
          sawClosingQuote = false;
          currentRow.push(currentField);
          currentField = '';
          continue;
        }
        if (ch === '\r') {
          sawClosingQuote = false;
          pendingCR = true;
          finalizeRow();
          lineNumber++;
          recordStartLine = lineNumber;
          continue;
        }
        if (ch === '\n') {
          sawClosingQuote = false;
          finalizeRow();
          lineNumber++;
          recordStartLine = lineNumber;
          continue;
        }
        // Whitespace after closing quote is tolerated; non-whitespace marks quote error
        if (ch !== ' ' && ch !== '\t') {
          afterClosingQuoteGarbage = true;
          sawClosingQuote = false;
        }
        currentField += ch;
        continue;
      }

      if (ch === '"') {
        if (currentField.length === 0) {
          inQuotes = true;
        } else {
          // Quote inside an unquoted field
          afterClosingQuoteGarbage = true;
          currentField += ch;
        }
      } else if (ch === ',') {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\r') {
        pendingCR = true;
        finalizeRow();
        lineNumber++;
        recordStartLine = lineNumber;
      } else if (ch === '\n') {
        finalizeRow();
        lineNumber++;
        recordStartLine = lineNumber;
      } else {
        currentField += ch;
      }
    }
  }

  if (inQuotes) {
    throw new CsvValidationError(
      'MALFORMED_CSV',
      `Malformed CSV: unclosed quoted field starting at line ${recordStartLine}`
    );
  }

  // Flush final row if there is any pending content
  if (currentField.length > 0 || currentRow.length > 0 || sawClosingQuote) {
    finalizeRow();
  }

  const finalHeaders = headers as string[] | null;
  if (finalHeaders === null || finalHeaders.length === 0) {
    throw new CsvValidationError('EMPTY_CSV', 'CSV file is empty or contains no headers');
  }

  return {
    headers: finalHeaders,
    originalHeaders,
    duplicateHeaders,
    columnCount: finalHeaders.length,
    totalRows,
    validRows,
    invalidRows,
    emptyLinesSkipped,
    sampleRows,
    invalidRowDetails,
  };
}

export async function parseCsvFile(
  filePath: string,
  options: ParseCsvOptions = {}
): Promise<CsvParseSummary> {
  const stream = createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  return parseCsvStream(stream, options);
}

export async function parseCsvString(
  csvData: string,
  options: ParseCsvOptions = {}
): Promise<CsvParseSummary> {
  const stream = Readable.from([csvData]);
  return parseCsvStream(stream, options);
}
