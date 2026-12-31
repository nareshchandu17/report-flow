import PDFDocument from 'pdfkit';
import { DynamicReportData } from 'shared';
import { drawChart, getChartHeight } from './charts';

export interface ReportData {
  title: string;
  dateRange: string;
  datasetName: string;
  currency: string;
  metrics: {
    totalRevenue: number;
    totalOrders: number;
    avgOrderValue: number;
    completedOrders: number;
  };
  tableData: any[];
}

export const generatePDF = (data: ReportData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'LETTER', bufferPages: true });
      const buffers: Buffer[] = [];

      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', reject);

      const brandColor = '#2563EB';
      const textDark = '#111827';
      const textMuted = '#6B7280';
      const bgLight = '#F3F4F6';
      const contentWidth = 512;

      doc.roundedRect(50, 45, 36, 36, 8).fill(brandColor);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('RF', 50, 55, { width: 36, align: 'center' });
      doc.fillColor(textDark).fontSize(20).text('ReportFlow', 100, 52);

      doc.font('Helvetica-Bold').fontSize(16).text(data.title, 50, 45, { align: 'right', width: contentWidth });
      doc.font('Helvetica').fontSize(10).fillColor(textMuted).text(`Dataset: ${data.datasetName}`, 50, 65, { align: 'right', width: contentWidth });
      doc.text(data.dateRange, 50, 78, { align: 'right', width: contentWidth });
      doc.text(`Generated: ${new Date().toLocaleString()}`, 50, 91, { align: 'right', width: contentWidth });
      doc.moveDown(3);

      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(14).text('Key Performance Indicators', 50, doc.y);
      doc.moveDown(1);

      const kpiY = doc.y;
      const kpiWidth = (contentWidth - 45) / 4;
      const kpiHeight = 65;

      const currencySymbols: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', INR: '₹' };
      const currencySymbol = currencySymbols[data.currency] || data.currency;
      const formatCurrency = (val: number) =>
        `${currencySymbol}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

      const kpis = [
        { label: 'Total Revenue', value: formatCurrency(data.metrics.totalRevenue) },
        { label: 'Total Orders', value: data.metrics.totalOrders.toLocaleString() },
        { label: 'Completed', value: data.metrics.completedOrders.toLocaleString() },
        { label: 'Avg Order Val', value: formatCurrency(data.metrics.avgOrderValue) },
      ];

      kpis.forEach((kpi, i) => {
        const x = 50 + i * (kpiWidth + 15);
        doc.roundedRect(x, kpiY, kpiWidth, kpiHeight, 6).fill(bgLight);
        doc.fillColor(textMuted).font('Helvetica').fontSize(10).text(kpi.label, x + 10, kpiY + 12, { width: kpiWidth - 20 });
        doc.fillColor(brandColor).font('Helvetica-Bold').fontSize(14).text(kpi.value, x + 10, kpiY + 35, { width: kpiWidth - 20 });
      });

      doc.y = kpiY + kpiHeight + 40;
      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(14).text('Revenue Analysis', 50, doc.y);
      doc.moveDown(1);

      let y = doc.y;
      doc.rect(50, y, contentWidth, 30).fill(brandColor);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10);
      const col1X = 65;
      const col2X = 250;
      const col3X = 400;
      doc.text('DATE / STATUS', col1X, y + 10);
      doc.text('ORDERS', col2X, y + 10, { width: 100, align: 'right' });
      doc.text('REVENUE', col3X, y + 10, { width: 150, align: 'right' });
      y += 30;
      doc.font('Helvetica').fontSize(10);

      let isAltRow = false;
      for (const row of data.tableData) {
        if (y > 700) {
          doc.addPage();
          y = 50;
          doc.rect(50, y, contentWidth, 30).fill(brandColor);
          doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10);
          doc.text('DATE / STATUS', col1X, y + 10);
          doc.text('ORDERS', col2X, y + 10, { width: 100, align: 'right' });
          doc.text('REVENUE', col3X, y + 10, { width: 150, align: 'right' });
          y += 30;
          doc.font('Helvetica').fontSize(10);
        }
        if (isAltRow) doc.rect(50, y, contentWidth, 25).fill('#F9FAFB');
        isAltRow = !isAltRow;
        const rowLabel = row.Date || row.customerName || row.status || 'N/A';
        const rowOrders = row.Orders?.toLocaleString() || row.count?.toLocaleString() || '0';
        const rowRev = row.Revenue ? formatCurrency(row.Revenue) : row.amount ? formatCurrency(row.amount) : '$0.00';
        doc.fillColor(textDark);
        doc.text(rowLabel, col1X, y + 8);
        doc.text(rowOrders, col2X, y + 8, { width: 100, align: 'right' });
        doc.text(rowRev, col3X, y + 8, { width: 150, align: 'right' });
        doc.strokeColor('#E5E7EB').lineWidth(1).moveTo(50, y + 25).lineTo(50 + contentWidth, y + 25).stroke();
        y += 25;
      }

      const pageCount = doc.bufferedPageRange().count;
      for (let i = 0; i < pageCount; i++) {
        doc.switchToPage(i);
        doc.fillColor(textMuted).fontSize(9).text(`Page ${i + 1} of ${pageCount}  •  ReportFlow Inc.`, 50, 750, { align: 'center', width: contentWidth });
        doc.strokeColor('#E5E7EB').lineWidth(1).moveTo(50, 740).lineTo(50 + contentWidth, 740).stroke();
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
};

function sanitizeCellText(value: unknown, maxChars = 160): string {
  if (value === null || value === undefined) return '';
  const text = String(value).replace(/\r\n|\r|\n/g, ' ');
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

function fmtNum(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return Number.isInteger(val)
    ? val.toLocaleString('en-US')
    : val.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function computeColumnWidths(headers: string[], rows: Record<string, string>[], totalWidth: number): number[] {
  if (headers.length === 0) return [];
  const sampleCount = Math.min(rows.length, 25);
  const weights = headers.map((header) => {
    let maxLen = Math.min(header.length, 32);
    for (let i = 0; i < sampleCount; i++) {
      const valLen = sanitizeCellText(rows[i]?.[header], 40).length;
      if (valLen > maxLen) maxLen = valLen;
    }
    return Math.max(8, maxLen);
  });
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const minColWidth = Math.min(55, totalWidth / headers.length);
  const rawWidths = weights.map((w) => Math.max(minColWidth, (w / weightSum) * totalWidth));
  const rawSum = rawWidths.reduce((a, b) => a + b, 0);
  return rawWidths.map((w) => (w / rawSum) * totalWidth);
}

function chunkColumns(headers: string[], maxPerGroup: number): string[][] {
  const groups: string[][] = [];
  for (let i = 0; i < headers.length; i += maxPerGroup) {
    groups.push(headers.slice(i, i + maxPerGroup));
  }
  return groups;
}

/**
 * Adaptive PDF report renderer driven by structured ReportModel (analytics + charts + schema + config).
 * Does not calculate statistics from raw CSV values.
 */
export const generateDynamicPDF = (data: DynamicReportData): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    try {
      const isLandscape = data.columnCount > 6;
      const margin = isLandscape ? 36 : 40;
      const pageWidth = isLandscape ? 792 : 612;
      const pageHeight = isLandscape ? 612 : 792;
      const contentWidth = pageWidth - margin * 2;
      const footerLineY = pageHeight - 44;
      const footerTextY = pageHeight - 34;
      const maxContentY = footerLineY - 14;
      const maxColumnsPerGroup = isLandscape ? 8 : 6;

      const sections = {
        executiveOverview: data.config?.sections?.executiveOverview ?? true,
        schemaOverview: data.config?.sections?.schemaOverview ?? true,
        statisticalSummary: data.config?.sections?.statisticalSummary ?? true,
        visualAnalytics: data.config?.sections?.visualAnalytics ?? true,
        dataPreview: data.config?.sections?.dataPreview ?? true,
        processingSummary: data.config?.sections?.processingSummary ?? true,
      };
      const includeStats = {
        numeric: data.config?.includeStats?.numeric ?? true,
        categorical: data.config?.includeStats?.categorical ?? true,
        date: data.config?.includeStats?.date ?? true,
      };
      const includeCharts = data.config?.includeCharts !== false;

      const doc = new PDFDocument({
        margin,
        size: 'LETTER',
        layout: isLandscape ? 'landscape' : 'portrait',
        bufferPages: true,
      });

      const buffers: Buffer[] = [];
      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', reject);

      const brandColor = '#2563EB';
      const headerBg = '#1E3A8A';
      const textDark = '#0F172A';
      const textMuted = '#64748B';
      const bgLight = '#F1F5F9';
      const altRowBg = '#F8FAFC';
      const borderColor = '#E2E8F0';
      const warnColor = '#B45309';

      // --- Brand Header ---
      doc.roundedRect(margin, margin, 34, 34, 7).fill(brandColor);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(15).text('RF', margin, margin + 10, { width: 34, align: 'center' });
      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(18).text('ReportFlow', margin + 44, margin + 8);

      const metaWidth = contentWidth * 0.58;
      const metaX = margin + contentWidth - metaWidth;
      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(13.5).text(sanitizeCellText(data.title, 80), metaX, margin, { width: metaWidth, align: 'right' });
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(textMuted)
        .text(`Source file: ${sanitizeCellText(data.sourceFileName, 90)}`, metaX, margin + 18, { width: metaWidth, align: 'right' })
        .text(`Dataset: ${sanitizeCellText(data.datasetName, 90)}`, metaX, margin + 29, { width: metaWidth, align: 'right' })
        .text(`Generated: ${new Date(data.generatedAt).toLocaleString()}`, metaX, margin + 40, { width: metaWidth, align: 'right' });

      let y = margin + 62;
      doc.strokeColor(borderColor).lineWidth(1).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
      y += 14;

      const ensureSpace = (neededHeight: number) => {
        if (y + neededHeight > maxContentY) {
          doc.addPage();
          y = margin;
          return true;
        }
        return false;
      };

      const drawSectionHeading = (title: string) => {
        ensureSpace(40);
        doc.fillColor(textDark).font('Helvetica-Bold').fontSize(12).text(title, margin, y);
        y += 16;
        doc.strokeColor(brandColor).lineWidth(1.5).moveTo(margin, y - 2).lineTo(margin + 36, y - 2).stroke();
        y += 6;
      };

      // --- Section A: Executive Overview ---
      if (sections.executiveOverview) {
        drawSectionHeading('Executive Overview');
        const completeness = data.analytics?.dataset.completenessPercent;
        const cardGap = 10;
        const cardWidth = (contentWidth - cardGap * 3) / 4;
        const cardHeight = 52;
        const cards = [
          { label: 'Total Records', value: data.totalRows.toLocaleString(), color: brandColor },
          { label: 'Columns', value: data.columnCount.toLocaleString(), color: brandColor },
          {
            label: 'Completeness',
            value: completeness !== undefined ? `${completeness.toFixed(1)}%` : `${data.validRows.toLocaleString()} valid`,
            color: '#059669',
          },
          {
            label: 'Invalid Rows',
            value: data.invalidRows.toLocaleString(),
            color: data.invalidRows > 0 ? '#DC2626' : textDark,
          },
        ];

        cards.forEach((card, i) => {
          const x = margin + i * (cardWidth + cardGap);
          doc.roundedRect(x, y, cardWidth, cardHeight, 6).fill(bgLight);
          doc.fillColor(textMuted).font('Helvetica').fontSize(8).text(card.label, x + 10, y + 10, { width: cardWidth - 20 });
          doc.fillColor(card.color).font('Helvetica-Bold').fontSize(14).text(card.value, x + 10, y + 26, { width: cardWidth - 20 });
        });
        y += cardHeight + 12;

        // Key numeric indicator strip (first up to 3 numeric columns)
        const keyNumeric = data.analytics?.numeric.filter((n) => n.count > 0).slice(0, 3) ?? [];
        if (keyNumeric.length > 0) {
          doc.font('Helvetica').fontSize(8).fillColor(textMuted);
          const summaryBits = keyNumeric.map(
            (n) => `${n.columnName}: avg ${fmtNum(n.mean)}, min ${fmtNum(n.min)}, max ${fmtNum(n.max)}`
          );
          doc.text(`Key numeric highlights — ${summaryBits.join('  |  ')}`, margin, y, { width: contentWidth });
          y += 16;
        } else {
          y += 6;
        }
      }

      // --- Section B: Schema Overview ---
      if (sections.schemaOverview && data.schemaColumns && data.schemaColumns.length > 0) {
        drawSectionHeading(
          `Schema Overview${data.schemaStatus === 'OVERRIDDEN' ? ' (User-Configured)' : ' (Auto-Detected)'}`
        );

        const sWidths = [
          contentWidth * 0.28,
          contentWidth * 0.14,
          contentWidth * 0.10,
          contentWidth * 0.10,
          contentWidth * 0.38,
        ];
        const sHeaders = ['Column Name', 'Final Type', 'Non-Empty', 'Missing', 'Sample Values'];
        const drawSchemaHeader = () => {
          doc.rect(margin, y, contentWidth, 21).fill(headerBg);
          let sx = margin;
          sHeaders.forEach((sh, i) => {
            doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(sh, sx + 5, y + 7, { width: sWidths[i] - 10 });
            sx += sWidths[i];
          });
          y += 21;
        };

        drawSchemaHeader();
        data.schemaColumns.forEach((col, idx) => {
          const displayColName = col.isCalculated
            ? `${col.originalName} [calc]`
            : col.originalName;
          const vals = [
            sanitizeCellText(displayColName, 45),
            col.status === 'OVERRIDDEN' ? `${col.selectedType} *` : col.selectedType,
            col.nonEmptyCount.toLocaleString(),
            col.missingCount.toLocaleString(),
            col.sampleValues.length > 0 ? sanitizeCellText(col.sampleValues.slice(0, 3).join(', '), 80) : '—',
          ];
          doc.font('Helvetica').fontSize(7.5);
          let rh = 19;
          vals.forEach((v, i) => {
            const h = doc.heightOfString(v, { width: sWidths[i] - 10 });
            if (h + 9 > rh) rh = h + 9;
          });
          rh = Math.min(34, rh);
          if (y + rh > maxContentY) {
            doc.addPage();
            y = margin;
            drawSchemaHeader();
          }
          if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(altRowBg);
          let sx = margin;
          vals.forEach((v, i) => {
            doc
              .fillColor(i === 1 && col.status === 'OVERRIDDEN' ? brandColor : textDark)
              .font(i === 1 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(7.5)
              .text(v, sx + 5, y + 5, { width: sWidths[i] - 10, height: rh - 7, ellipsis: true });
            sx += sWidths[i];
          });
          doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
          y += rh;
        });
        y += 16;
      }

      // --- Calculated Metric Definitions (Phase 4) ---
      if (data.formulas && data.formulas.length > 0) {
        drawSectionHeading('Calculated Metrics (Derived Columns)');
        const fw = [contentWidth * 0.24, contentWidth * 0.48, contentWidth * 0.14, contentWidth * 0.14];
        const fh = ['Metric Name', 'Formula Expression', 'Result Type', 'Errors'];
        const drawFormulaHeader = () => {
          doc.rect(margin, y, contentWidth, 20).fill(headerBg);
          let fx = margin;
          fh.forEach((h, i) => {
            doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(h, fx + 4, y + 6, { width: fw[i] - 8 });
            fx += fw[i];
          });
          y += 20;
        };
        drawFormulaHeader();
        data.formulas.forEach((fm, idx) => {
          const errCount = data.formulaSummary?.errorsByMetric[fm.id] || 0;
          const exprText = sanitizeCellText(fm.expression, 95);
          doc.font('Helvetica').fontSize(7.5);
          const rh = Math.min(34, Math.max(19, doc.heightOfString(exprText, { width: fw[1] - 8 }) + 10));
          if (y + rh > maxContentY) {
            doc.addPage();
            y = margin;
            drawFormulaHeader();
          }
          if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(altRowBg);
          const vals = [
            sanitizeCellText(fm.name, 34),
            exprText,
            fm.resultType || 'Decimal',
            errCount.toLocaleString(),
          ];
          let fx = margin;
          vals.forEach((v, i) => {
            doc
              .fillColor(i === 3 && errCount > 0 ? '#DC2626' : i === 0 ? brandColor : textDark)
              .font(i === 0 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(7.5)
              .text(v, fx + 4, y + 5, { width: fw[i] - 8, height: rh - 7, ellipsis: true });
            fx += fw[i];
          });
          doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
          y += rh;
        });
        y += 14;
      }

      // --- Section C: Statistical Summary ---
      if (sections.statisticalSummary && data.analytics) {
        const numStats = includeStats.numeric ? data.analytics.numeric : [];
        const catStats = includeStats.categorical ? data.analytics.categorical : [];
        const dateStats = includeStats.date ? data.analytics.dates : [];

        if (numStats.length > 0 || catStats.length > 0 || dateStats.length > 0) {
          drawSectionHeading('Statistical Summary');
        }

        // Numeric Table
        if (numStats.length > 0) {
          ensureSpace(46);
          doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(9).text('Numeric Columns (Integer / Decimal)', margin, y);
          y += 14;
          const nw = [0.24, 0.09, 0.09, 0.12, 0.12, 0.12, 0.11, 0.11].map((p) => contentWidth * p);
          const nh = ['Column', 'Count', 'Missing', 'Min', 'Max', 'Sum', 'Average', 'Median'];
          const drawNumHeader = () => {
            doc.rect(margin, y, contentWidth, 20).fill(headerBg);
            let nx = margin;
            nh.forEach((h, i) => {
              doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(h, nx + 4, y + 6, {
                width: nw[i] - 8,
                align: i === 0 ? 'left' : 'right',
              });
              nx += nw[i];
            });
            y += 20;
          };
          drawNumHeader();
          numStats.forEach((n, idx) => {
            const rh = 19;
            if (y + rh > maxContentY) {
              doc.addPage();
              y = margin;
              drawNumHeader();
            }
            if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(altRowBg);
            const vals = [
              sanitizeCellText(n.columnName, 32),
              n.count.toLocaleString(),
              n.missingCount.toLocaleString(),
              fmtNum(n.min),
              fmtNum(n.max),
              fmtNum(n.sum),
              fmtNum(n.mean),
              fmtNum(n.median),
            ];
            let nx = margin;
            vals.forEach((v, i) => {
              doc.fillColor(textDark).font('Helvetica').fontSize(7.5).text(v, nx + 4, y + 6, {
                width: nw[i] - 8,
                align: i === 0 ? 'left' : 'right',
                ellipsis: true,
              });
              nx += nw[i];
            });
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
            y += rh;
          });
          // Std dev note
          const stdBits = numStats.filter((n) => n.stdDev !== null).slice(0, 6).map((n) => `${n.columnName}: ${fmtNum(n.stdDev)}`);
          if (stdBits.length > 0) {
            y += 4;
            doc.fillColor(textMuted).font('Helvetica').fontSize(7).text(`Std. Dev. — ${stdBits.join('  •  ')}`, margin, y, { width: contentWidth });
            y += 12;
          } else {
            y += 10;
          }
        }

        // Categorical / Boolean Table
        if (catStats.length > 0) {
          ensureSpace(46);
          doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(9).text('Categorical & Boolean Columns', margin, y);
          y += 14;
          const cw = [0.24, 0.10, 0.10, 0.11, 0.45].map((p) => contentWidth * p);
          const ch = ['Column', 'Unique', 'Empty', 'Cardinality', 'Most Frequent Values'];
          const drawCatHeader = () => {
            doc.rect(margin, y, contentWidth, 20).fill(headerBg);
            let cx = margin;
            ch.forEach((h, i) => {
              doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(h, cx + 4, y + 6, { width: cw[i] - 8 });
              cx += cw[i];
            });
            y += 20;
          };
          drawCatHeader();
          catStats.forEach((c, idx) => {
            const topStr = c.isHighCardinality
              ? `High cardinality (${c.uniqueCount}${c.cardinalityCapped ? '+' : ''} unique values)`
              : c.topValues.slice(0, 4).map((t) => `${sanitizeCellText(t.value, 20)} (${t.count}, ${t.percent}%)`).join('; ') || '—';
            const vals = [
              sanitizeCellText(c.columnName, 32),
              `${c.uniqueCount.toLocaleString()}${c.cardinalityCapped ? '+' : ''}`,
              c.missingCount.toLocaleString(),
              c.isHighCardinality ? 'High' : 'Normal',
              topStr,
            ];
            doc.font('Helvetica').fontSize(7.5);
            const rh = Math.min(34, Math.max(19, doc.heightOfString(topStr, { width: cw[4] - 8 }) + 10));
            if (y + rh > maxContentY) {
              doc.addPage();
              y = margin;
              drawCatHeader();
            }
            if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(altRowBg);
            let cx = margin;
            vals.forEach((v, i) => {
              doc.fillColor(textDark).font('Helvetica').fontSize(7.5).text(v, cx + 4, y + 5, {
                width: cw[i] - 8,
                height: rh - 7,
                ellipsis: true,
              });
              cx += cw[i];
            });
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
            y += rh;
          });
          y += 12;
        }

        // Date / DateTime Table
        if (dateStats.length > 0) {
          ensureSpace(46);
          doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(9).text('Date & DateTime Columns', margin, y);
          y += 14;
          const dw = [0.24, 0.10, 0.10, 0.22, 0.22, 0.12].map((p) => contentWidth * p);
          const dh = ['Column', 'Valid', 'Missing', 'Earliest', 'Latest', 'Span (days)'];
          const drawDateHeader = () => {
            doc.rect(margin, y, contentWidth, 20).fill(headerBg);
            let dx = margin;
            dh.forEach((h, i) => {
              doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(h, dx + 4, y + 6, { width: dw[i] - 8 });
              dx += dw[i];
            });
            y += 20;
          };
          drawDateHeader();
          dateStats.forEach((d, idx) => {
            const rh = 19;
            if (y + rh > maxContentY) {
              doc.addPage();
              y = margin;
              drawDateHeader();
            }
            if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(altRowBg);
            const vals = [
              sanitizeCellText(d.columnName, 32),
              d.count.toLocaleString(),
              d.missingCount.toLocaleString(),
              d.earliest || '—',
              d.latest || '—',
              d.rangeDays !== null ? d.rangeDays.toLocaleString() : '—',
            ];
            let dx = margin;
            vals.forEach((v, i) => {
              doc.fillColor(textDark).font('Helvetica').fontSize(7.5).text(v, dx + 4, y + 6, {
                width: dw[i] - 8,
                ellipsis: true,
              });
              dx += dw[i];
            });
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
            y += rh;
          });
          y += 14;
        }
      }

      // --- Section D: Visual Analytics ---
      if (sections.visualAnalytics && includeCharts && data.charts && data.charts.length > 0) {
        drawSectionHeading('Visual Analytics');
        for (const chart of data.charts) {
          const needed = getChartHeight(chart) + 12;
          ensureSpace(needed);
          y = drawChart(doc, chart, margin, y, contentWidth);
        }
        y += 6;
      }

      // --- Section E: Data Preview ---
      if (sections.dataPreview) {
        drawSectionHeading('Data Preview');
        const previewText =
          data.totalRows === 0
            ? 'No data rows found in the uploaded CSV (headers only).'
            : data.totalRows > data.previewRows.length
            ? `Showing first ${data.previewRows.length.toLocaleString()} of ${data.totalRows.toLocaleString()} total row(s) (preview limit: ${data.previewLimit}).`
            : `Showing all ${data.previewRows.length.toLocaleString()} row(s).`;

        doc.fillColor(textMuted).font('Helvetica').fontSize(8.5).text(previewText, margin, y, { width: contentWidth });
        y += 15;

        const columnGroups = chunkColumns(data.headers, maxColumnsPerGroup);
        const cellPaddingX = 5;
        const cellPaddingY = 4;
        const fontSize = data.columnCount > 6 ? 7 : 8;

        const drawTableHeader = (groupHeaders: string[], colWidths: number[]) => {
          doc.font('Helvetica-Bold').fontSize(fontSize);
          let maxHeaderHeight = 14;
          groupHeaders.forEach((h, idx) => {
            const textWidth = Math.max(12, colWidths[idx] - cellPaddingX * 2);
            const height = doc.heightOfString(sanitizeCellText(h, 80), { width: textWidth });
            if (height > maxHeaderHeight) maxHeaderHeight = height;
          });
          const rowHeight = Math.min(40, maxHeaderHeight + cellPaddingY * 2);
          ensureSpace(rowHeight + 16);
          doc.rect(margin, y, contentWidth, rowHeight).fill(headerBg);
          let x = margin;
          groupHeaders.forEach((h, idx) => {
            const colWidth = colWidths[idx];
            doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(fontSize).text(sanitizeCellText(h, 80), x + cellPaddingX, y + cellPaddingY, {
              width: Math.max(12, colWidth - cellPaddingX * 2),
              height: rowHeight - cellPaddingY * 2,
              ellipsis: true,
            });
            x += colWidth;
          });
          y += rowHeight;
        };

        columnGroups.forEach((groupHeaders, groupIndex) => {
          if (groupIndex > 0) y += 12;
          if (columnGroups.length > 1) {
            const startCol = groupIndex * maxColumnsPerGroup + 1;
            const endCol = startCol + groupHeaders.length - 1;
            ensureSpace(32);
            doc.fillColor(textMuted).font('Helvetica-Bold').fontSize(8.5).text(
              `Columns ${startCol}–${endCol} of ${data.headers.length} (Group ${groupIndex + 1} of ${columnGroups.length})`,
              margin,
              y
            );
            y += 13;
          }
          const colWidths = computeColumnWidths(groupHeaders, data.previewRows, contentWidth);
          drawTableHeader(groupHeaders, colWidths);

          if (data.previewRows.length === 0) {
            doc.rect(margin, y, contentWidth, 24).fill(altRowBg);
            doc.fillColor(textMuted).font('Helvetica-Oblique').fontSize(8.5).text('No data records to display.', margin + 6, y + 7);
            y += 24;
            return;
          }

          data.previewRows.forEach((row, rowIdx) => {
            doc.font('Helvetica').fontSize(fontSize);
            let maxCellHeight = 11;
            groupHeaders.forEach((h, idx) => {
              const val = sanitizeCellText(row[h], 140);
              const height = doc.heightOfString(val || ' ', { width: Math.max(12, colWidths[idx] - cellPaddingX * 2) });
              if (height > maxCellHeight) maxCellHeight = height;
            });
            const rowHeight = Math.min(44, maxCellHeight + cellPaddingY * 2);
            if (y + rowHeight > maxContentY) {
              doc.addPage();
              y = margin;
              drawTableHeader(groupHeaders, colWidths);
            }
            if (rowIdx % 2 === 1) doc.rect(margin, y, contentWidth, rowHeight).fill(altRowBg);
            let x = margin;
            groupHeaders.forEach((h, idx) => {
              const val = sanitizeCellText(row[h], 140);
              doc.fillColor(textDark).font('Helvetica').fontSize(fontSize).text(val, x + cellPaddingX, y + cellPaddingY, {
                width: Math.max(12, colWidths[idx] - cellPaddingX * 2),
                height: rowHeight - cellPaddingY * 2,
                ellipsis: true,
              });
              x += colWidths[idx];
            });
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rowHeight).lineTo(margin + contentWidth, y + rowHeight).stroke();
            y += rowHeight;
          });
        });
        y += 16;
      }

      // --- Section F: Processing Summary ---
      if (sections.processingSummary) {
        drawSectionHeading('Processing Summary');
        const summaryLines = [
          `Total records encountered: ${data.totalRows.toLocaleString()}`,
          `Successfully processed records: ${data.validRows.toLocaleString()}`,
          `Invalid / malformed rows: ${data.invalidRows.toLocaleString()}`,
          `Empty lines skipped: ${data.emptyLinesSkipped.toLocaleString()}`,
          `Total missing values: ${(data.analytics?.dataset.totalMissingValues ?? 0).toLocaleString()}`,
          `Duplicate records detected: ${(data.analytics?.dataset.duplicateRecords ?? 0).toLocaleString()}${data.analytics?.dataset.duplicateTrackingCapped ? '+' : ''}`,
          `Schema status: ${data.schemaStatus || 'DETECTED'}`,
          `Page layout: ${isLandscape ? 'Landscape (auto-selected for wide dataset)' : 'Portrait'}`,
        ];

        doc.font('Helvetica').fontSize(8.5).fillColor(textDark);
        for (const line of summaryLines) {
          ensureSpace(13);
          doc.text(`• ${line}`, margin + 6, y, { width: contentWidth - 12 });
          y += 12;
        }

        if (data.duplicateHeaders.length > 0) {
          y += 8;
          ensureSpace(24);
          doc.fillColor(warnColor).font('Helvetica-Bold').fontSize(9).text(`Duplicate Headers Disambiguated (${data.duplicateHeaders.length})`, margin, y);
          y += 13;
          doc.font('Helvetica').fontSize(8).fillColor(textDark);
          for (const dup of data.duplicateHeaders) {
            ensureSpace(12);
            doc.text(`• Column #${dup.index + 1}: "${sanitizeCellText(dup.original, 50)}" renamed to "${sanitizeCellText(dup.renamedTo, 50)}"`, margin + 6, y, { width: contentWidth - 12 });
            y += 11;
          }
        }

        if (data.invalidRowDetails.length > 0) {
          y += 8;
          ensureSpace(24);
          doc.fillColor('#DC2626').font('Helvetica-Bold').fontSize(9).text(`Invalid Rows Sample (${data.invalidRowDetails.length} of ${data.invalidRows})`, margin, y);
          y += 13;
          doc.font('Helvetica').fontSize(7.5).fillColor(textDark);
          for (const inv of data.invalidRowDetails) {
            const line = `• Row ${inv.rowNumber} (line ${inv.lineNumber}): ${inv.reason} | ${sanitizeCellText(inv.rawPreview, 90)}`;
            const h = doc.heightOfString(line, { width: contentWidth - 12 });
            ensureSpace(h + 3);
            doc.text(line, margin + 6, y, { width: contentWidth - 12 });
            y += h + 2;
          }
        }

        if (data.typeValidation && data.typeValidation.failureCount > 0) {
          y += 8;
          ensureSpace(24);
          doc.fillColor('#DC2626').font('Helvetica-Bold').fontSize(9).text(`Schema Type Validation Failures (${data.typeValidation.failureCount.toLocaleString()})`, margin, y);
          y += 13;
          doc.font('Helvetica').fontSize(7.5).fillColor(textDark);
          for (const f of data.typeValidation.sampleFailures) {
            const line = `• Row ${f.rowNumber}, "${sanitizeCellText(f.columnName, 36)}" (${f.expectedType}): ${sanitizeCellText(f.reason, 85)}`;
            const h = doc.heightOfString(line, { width: contentWidth - 12 });
            ensureSpace(h + 3);
            doc.text(line, margin + 6, y, { width: contentWidth - 12 });
            y += h + 2;
          }
        }
        if (data.formulaSummary && data.formulaSummary.errorCount > 0) {
          y += 8;
          ensureSpace(24);
          doc.fillColor('#DC2626').font('Helvetica-Bold').fontSize(9).text(`Formula Calculation Errors (${data.formulaSummary.errorCount.toLocaleString()})`, margin, y);
          y += 13;
          doc.font('Helvetica').fontSize(7.5).fillColor(textDark);
          for (const err of data.formulaSummary.sampleErrors) {
            const line = `• Row ${err.rowNumber}, "${sanitizeCellText(err.metricName, 36)}": ${sanitizeCellText(err.reason, 85)}`;
            const h = doc.heightOfString(line, { width: contentWidth - 12 });
            ensureSpace(h + 3);
            doc.text(line, margin + 6, y, { width: contentWidth - 12 });
            y += h + 2;
          }
        }
      }

      // --- Footer on every page ---
      const pageCount = doc.bufferedPageRange().count;
      for (let i = 0; i < pageCount; i++) {
        doc.switchToPage(i);
        doc.strokeColor(borderColor).lineWidth(0.75).moveTo(margin, footerLineY).lineTo(margin + contentWidth, footerLineY).stroke();
        doc.fillColor(textMuted).font('Helvetica').fontSize(8).text(
          `Page ${i + 1} of ${pageCount}  •  ReportFlow  •  ${sanitizeCellText(data.sourceFileName, 50)}`,
          margin,
          footerTextY,
          { width: contentWidth, align: 'center' }
        );
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
};
