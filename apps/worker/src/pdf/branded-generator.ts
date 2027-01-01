import PDFDocument from 'pdfkit';
import { DynamicReportData, ReportAnalyticsData, ReportLayoutConfig, ReportWidgetConfig } from 'shared';
import fs from 'fs';

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
};

function fmtCurrency(val: number, currency: string): string {
  const sym = CURRENCY_SYMBOLS[currency] || `${currency} `;
  return `${sym}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getFonts(family: ReportLayoutConfig['theme']['fontFamily']) {
  if (family === 'Times-Roman') return { regular: 'Times-Roman', bold: 'Times-Bold' };
  if (family === 'Courier') return { regular: 'Courier', bold: 'Courier-Bold' };
  return { regular: 'Helvetica', bold: 'Helvetica-Bold' };
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const DONUT_PALETTE = ['#2563EB', '#059669', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#64748B'];

function drawDonutSegment(
  doc: PDFKit.PDFDocument,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
  color: string
) {
  const steps = Math.max(8, Math.ceil(((endAngle - startAngle) / (Math.PI * 2)) * 48));
  doc.save();
  doc.moveTo(cx + Math.cos(startAngle) * outerR, cy + Math.sin(startAngle) * outerR);
  for (let i = 1; i <= steps; i++) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    doc.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
  }
  for (let i = steps; i >= 0; i--) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    doc.lineTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
  }
  doc.closePath().fill(color);
  doc.restore();
}

export interface BrandedPdfInput {
  analytics: ReportAnalyticsData;
  layout: ReportLayoutConfig;
  logoPath?: string | null;
  outputStream?: NodeJS.WritableStream;
}

export function generateBrandedPDF({ analytics, layout, logoPath, outputStream }: BrandedPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const margin = 42;
      const pageWidth = 612;
      const pageHeight = 792;
      const contentWidth = pageWidth - margin * 2;
      const footerLineY = pageHeight - 44;
      const footerTextY = pageHeight - 34;
      const maxY = footerLineY - 14;

      const { theme, branding } = layout;
      const fonts = getFonts(theme.fontFamily);
      const primary = theme.primaryColor;
      const accent = theme.accentColor;
      const textDark = '#0F172A';
      const textMuted = '#64748B';
      const borderColor = '#E2E8F0';
      const cardBg = '#F8FAFC';

      const doc = new PDFDocument({
        margin,
        size: 'LETTER',
        bufferPages: true,
      });

      const buffers: Buffer[] = [];
      if (outputStream) {
        doc.pipe(outputStream);
        outputStream.on('finish', () => resolve(Buffer.alloc(0)));
        outputStream.on('error', reject);
        doc.on('error', reject);
      } else {
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => resolve(Buffer.concat(buffers)));
        doc.on('error', reject);
      }

      // --- Branded Header ---
      doc.rect(0, 0, pageWidth, 6).fill(primary);

      let logoDrawn = false;
      if (logoPath && fs.existsSync(logoPath)) {
        try {
          doc.image(logoPath, margin, margin - 6, { fit: [110, 38], valign: 'center' });
          logoDrawn = true;
        } catch {
          logoDrawn = false;
        }
      }

      if (!logoDrawn) {
        doc.roundedRect(margin, margin - 4, 34, 34, 7).fill(primary);
        doc
          .fillColor('#FFFFFF')
          .font(fonts.bold)
          .fontSize(14)
          .text(branding.companyName.slice(0, 2).toUpperCase(), margin, margin + 6, {
            width: 34,
            align: 'center',
          });
      }

      doc
        .fillColor(primary)
        .font(fonts.bold)
        .fontSize(16)
        .text(truncate(branding.companyName, 40), logoDrawn ? margin + 120 : margin + 44, margin + 2, {
          width: contentWidth * 0.52,
        });

      const metaW = contentWidth * 0.46;
      const metaX = margin + contentWidth - metaW;
      doc
        .fillColor(textDark)
        .font(fonts.bold)
        .fontSize(12)
        .text(truncate(analytics.datasetName, 50), metaX, margin - 2, { width: metaW, align: 'right' });
      doc
        .fillColor(textMuted)
        .font(fonts.regular)
        .fontSize(8.5)
        .text(analytics.dateRange, metaX, margin + 14, { width: metaW, align: 'right' })
        .text(`Generated: ${new Date().toLocaleString()}`, metaX, margin + 26, { width: metaW, align: 'right' });

      let y = margin + 48;
      doc.strokeColor(borderColor).lineWidth(1).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
      y += 16;

      const ensureSpace = (needed: number) => {
        if (y + needed > maxY) {
          doc.addPage();
          doc.rect(0, 0, pageWidth, 4).fill(primary);
          y = margin;
        }
      };

      const drawWidgetHeading = (title: string) => {
        doc.fillColor(primary).font(fonts.bold).fontSize(11).text(truncate(title, 70), margin, y);
        y += 15;
        doc.strokeColor(accent).lineWidth(1.5).moveTo(margin, y - 2).lineTo(margin + 32, y - 2).stroke();
        y += 6;
      };

      // --- Render Visible Widgets in Exact User-Defined Order ---
      const visibleWidgets: ReportWidgetConfig[] = layout.widgets.filter((w) => w.visible !== false);

      for (const widget of visibleWidgets) {
        if (widget.type === 'kpi_summary') {
          ensureSpace(88);
          drawWidgetHeading(widget.title);
          const gap = 10;
          const cw = (contentWidth - gap * 3) / 4;
          const ch = 54;
          const kpis = [
            { label: 'Total Revenue', value: fmtCurrency(analytics.kpis.totalRevenue, analytics.currency) },
            { label: 'Total Orders', value: analytics.kpis.totalOrders.toLocaleString() },
            { label: 'Avg Order Value', value: fmtCurrency(analytics.kpis.avgOrderValue, analytics.currency) },
            { label: 'Completion Rate', value: `${analytics.kpis.completionRate.toFixed(1)}%` },
          ];
          kpis.forEach((kpi, i) => {
            const x = margin + i * (cw + gap);
            doc.roundedRect(x, y, cw, ch, 6).fillAndStroke(cardBg, borderColor);
            doc.rect(x, y, 3, ch).fill(i % 2 === 0 ? primary : accent);
            doc.fillColor(textMuted).font(fonts.regular).fontSize(7.5).text(kpi.label, x + 10, y + 11, { width: cw - 16 });
            doc.fillColor(textDark).font(fonts.bold).fontSize(12.5).text(kpi.value, x + 10, y + 27, { width: cw - 16, ellipsis: true });
          });
          y += ch + 18;
          continue;
        }

        if (widget.type === 'revenue_trend_chart') {
          ensureSpace(190);
          drawWidgetHeading(widget.title);
          const boxH = 152;
          doc.roundedRect(margin, y, contentWidth, boxH, 6).fillAndStroke(cardBg, borderColor);

          const data = analytics.revenueByDate;
          if (data.length === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(9).text('No time-series revenue data available.', margin + 16, y + 66);
            y += boxH + 16;
            continue;
          }

          const px = margin + 48;
          const py = y + 20;
          const pw = contentWidth - 68;
          const ph = boxH - 52;
          const maxRev = Math.max(1, ...data.map((d) => d.revenue));
          const minRev = Math.min(...data.map((d) => d.revenue));

          for (let g = 0; g <= 2; g++) {
            const gy = py + (g / 2) * ph;
            const tick = maxRev * (1 - g / 2);
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(px, gy).lineTo(px + pw, gy).stroke();
            doc.fillColor(textMuted).font(fonts.regular).fontSize(6.5).text(fmtCurrency(tick, analytics.currency), margin + 4, gy - 4, {
              width: 40,
              align: 'right',
            });
          }

          const stepX = data.length > 1 ? pw / (data.length - 1) : 0;
          const coords = data.map((d, i) => ({
            x: data.length > 1 ? px + i * stepX : px + pw / 2,
            y: py + ph - (d.revenue / maxRev) * ph,
            label: d.date,
          }));

          if (widget.config?.chartStyle === 'area' && coords.length > 1) {
            doc.save();
            doc.moveTo(coords[0].x, py + ph);
            coords.forEach((pt) => doc.lineTo(pt.x, pt.y));
            doc.lineTo(coords[coords.length - 1].x, py + ph).closePath();
            doc.fillOpacity(0.14).fill(accent).fillOpacity(1);
            doc.restore();
          }

          doc.strokeColor(accent).lineWidth(1.8);
          coords.forEach((pt, i) => {
            if (i === 0) doc.moveTo(pt.x, pt.y);
            else doc.lineTo(pt.x, pt.y);
          });
          doc.stroke();

          const labelStep = Math.max(1, Math.ceil(coords.length / 6));
          coords.forEach((pt, i) => {
            doc.circle(pt.x, pt.y, 2.2).fill(primary);
            if (i % labelStep === 0 || i === coords.length - 1) {
              doc.fillColor(textMuted).font(fonts.regular).fontSize(6).text(pt.label.slice(5), pt.x - 18, py + ph + 6, {
                width: 36,
                align: 'center',
              });
            }
          });

          doc
            .fillColor(textMuted)
            .font(fonts.regular)
            .fontSize(6.5)
            .text(
              `Min: ${fmtCurrency(minRev, analytics.currency)}  •  Max: ${fmtCurrency(maxRev, analytics.currency)}  •  ${data.length} point(s)`,
              px,
              y + boxH - 14,
              { width: pw, align: 'right' }
            );
          y += boxH + 16;
          continue;
        }

        if (widget.type === 'category_bar_chart') {
          const items = analytics.revenueByCategory.slice(0, 8);
          const boxH = 30 + Math.max(1, items.length) * 19;
          ensureSpace(boxH + 30);
          drawWidgetHeading(widget.title);
          doc.roundedRect(margin, y, contentWidth, boxH, 6).fillAndStroke(cardBg, borderColor);

          if (items.length === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(9).text('No category revenue data available.', margin + 16, y + 18);
            y += boxH + 16;
            continue;
          }

          const maxVal = Math.max(1, ...items.map((it) => it.revenue));
          const labelW = 140;
          const valW = 86;
          const barAreaW = contentWidth - labelW - valW - 44;
          let ry = y + 14;

          items.forEach((item) => {
            const bw = Math.max(2, (item.revenue / maxVal) * barAreaW);
            doc.fillColor(textDark).font(fonts.regular).fontSize(7.5).text(truncate(item.category, 26), margin + 12, ry + 2, { width: labelW, ellipsis: true });
            const bx = margin + 12 + labelW + 8;
            doc.roundedRect(bx, ry + 1, barAreaW, 11, 2).fill(borderColor);
            doc.roundedRect(bx, ry + 1, bw, 11, 2).fill(primary);
            doc.fillColor(textMuted).font(fonts.regular).fontSize(7.5).text(fmtCurrency(item.revenue, analytics.currency), bx + barAreaW + 8, ry + 2, {
              width: valW,
              align: 'right',
            });
            ry += 19;
          });
          y += boxH + 16;
          continue;
        }

        if (widget.type === 'status_donut_chart') {
          const boxH = 148;
          ensureSpace(boxH + 30);
          drawWidgetHeading(widget.title);
          doc.roundedRect(margin, y, contentWidth, boxH, 6).fillAndStroke(cardBg, borderColor);

          const statuses = analytics.ordersByStatus;
          if (statuses.length === 0 || analytics.kpis.totalOrders === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(9).text('No order status data available.', margin + 16, y + 64);
            y += boxH + 16;
            continue;
          }

          const cx = margin + 86;
          const cy = y + boxH / 2;
          const outerR = 48;
          const innerR = 26;
          let angle = -Math.PI / 2;
          statuses.forEach((st, idx) => {
            const slice = (st.count / analytics.kpis.totalOrders) * Math.PI * 2;
            const color = DONUT_PALETTE[idx % DONUT_PALETTE.length];
            drawDonutSegment(doc, cx, cy, outerR, innerR, angle, angle + slice, color);
            angle += slice;
          });

          doc.fillColor(textDark).font(fonts.bold).fontSize(11).text(String(analytics.kpis.totalOrders), cx - 22, cy - 8, { width: 44, align: 'center' });
          doc.fillColor(textMuted).font(fonts.regular).fontSize(6.5).text('orders', cx - 22, cy + 5, { width: 44, align: 'center' });

          // Legend
          let ly = y + 26;
          const lx = margin + 178;
          statuses.forEach((st, idx) => {
            const color = DONUT_PALETTE[idx % DONUT_PALETTE.length];
            doc.roundedRect(lx, ly + 1, 9, 9, 2).fill(color);
            doc
              .fillColor(textDark)
              .font(fonts.bold)
              .fontSize(8)
              .text(st.status, lx + 16, ly + 1, { width: 120 });
            doc
              .fillColor(textMuted)
              .font(fonts.regular)
              .fontSize(8)
              .text(`${st.count.toLocaleString()} (${st.percent.toFixed(1)}%)  •  ${fmtCurrency(st.amount, analytics.currency)}`, lx + 130, ly + 1, {
                width: contentWidth - 320,
              });
            ly += 19;
          });
          y += boxH + 16;
          continue;
        }

        if (widget.type === 'top_orders_table') {
          const limit = widget.config?.limit ?? 10;
          const rows = analytics.topOrders.slice(0, limit);
          ensureSpace(72);
          drawWidgetHeading(widget.title);

          const cols = [0.38, 0.22, 0.20, 0.20].map((p) => contentWidth * p);
          const headers = ['Customer', 'Date', 'Status', 'Amount'];
          const drawHeader = () => {
            doc.rect(margin, y, contentWidth, 21).fill(primary);
            let tx = margin;
            headers.forEach((h, i) => {
              doc.fillColor('#FFFFFF').font(fonts.bold).fontSize(8).text(h, tx + 6, y + 7, {
                width: cols[i] - 12,
                align: i === 3 ? 'right' : 'left',
              });
              tx += cols[i];
            });
            y += 21;
          };

          drawHeader();
          if (rows.length === 0) {
            doc.rect(margin, y, contentWidth, 24).fill(cardBg);
            doc.fillColor(textMuted).font(fonts.regular).fontSize(8.5).text('No orders found.', margin + 8, y + 8);
            y += 24;
          } else {
            rows.forEach((row, idx) => {
              const rh = 20;
              if (y + rh > maxY) {
                doc.addPage();
                doc.rect(0, 0, pageWidth, 4).fill(primary);
                y = margin;
                drawHeader();
              }
              if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(cardBg);
              const vals = [
                truncate(row.customerName, 34),
                row.createdAt.slice(0, 10),
                row.status,
                fmtCurrency(row.amount, analytics.currency),
              ];
              let tx = margin;
              vals.forEach((v, i) => {
                doc.fillColor(textDark).font(fonts.regular).fontSize(8).text(v, tx + 6, y + 6, {
                  width: cols[i] - 12,
                  align: i === 3 ? 'right' : 'left',
                  ellipsis: true,
                });
                tx += cols[i];
              });
              doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
              y += rh;
            });
          }
          y += 16;
          continue;
        }

        if (widget.type === 'executive_notes') {
          const text = widget.config?.text?.trim() || 'No executive notes provided.';
          doc.font(fonts.regular).fontSize(9);
          const textH = doc.heightOfString(text, { width: contentWidth - 28 });
          const boxH = Math.max(40, textH + 22);
          ensureSpace(boxH + 30);
          drawWidgetHeading(widget.title);
          doc.roundedRect(margin, y, contentWidth, boxH, 5).fillAndStroke(cardBg, borderColor);
          doc.rect(margin, y, 4, boxH).fill(accent);
          doc.fillColor(textDark).font(fonts.regular).fontSize(9).text(text, margin + 14, y + 11, {
            width: contentWidth - 28,
          });
          y += boxH + 16;
        }
      }

      // --- Branded Footer ---
      const pageCount = doc.bufferedPageRange().count;
      for (let i = 0; i < pageCount; i++) {
        doc.switchToPage(i);
        doc.strokeColor(borderColor).lineWidth(0.75).moveTo(margin, footerLineY).lineTo(margin + contentWidth, footerLineY).stroke();
        const parts: string[] = [];
        if (branding.footerText) parts.push(truncate(branding.footerText, 60));
        if (theme.showPageNumbers) parts.push(`Page ${i + 1} of ${pageCount}`);
        doc
          .fillColor(textMuted)
          .font(fonts.regular)
          .fontSize(8)
          .text(parts.join('  •  '), margin, footerTextY, { width: contentWidth, align: 'center' });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export interface BrandedDynamicPdfInput {
  data: DynamicReportData;
  layout: ReportLayoutConfig;
  logoPath?: string | null;
  outputStream?: NodeJS.WritableStream;
}

function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return Number.isInteger(val)
    ? val.toLocaleString('en-US')
    : val.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function generateBrandedDynamicPDF({ data, layout, logoPath, outputStream }: BrandedDynamicPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const margin = 42;
      const pageWidth = 612;
      const pageHeight = 792;
      const contentWidth = pageWidth - margin * 2;
      const footerLineY = pageHeight - 44;
      const footerTextY = pageHeight - 34;
      const maxY = footerLineY - 14;

      const { theme, branding } = layout;
      const fonts = getFonts(theme.fontFamily);
      const primary = theme.primaryColor;
      const accent = theme.accentColor;
      const textDark = '#0F172A';
      const textMuted = '#64748B';
      const borderColor = '#E2E8F0';
      const cardBg = '#F8FAFC';

      const doc = new PDFDocument({
        margin,
        size: 'LETTER',
        bufferPages: true,
      });

      const buffers: Buffer[] = [];
      if (outputStream) {
        doc.pipe(outputStream);
        outputStream.on('finish', () => resolve(Buffer.alloc(0)));
        outputStream.on('error', reject);
        doc.on('error', reject);
      } else {
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => resolve(Buffer.concat(buffers)));
        doc.on('error', reject);
      }

      // --- Branded Header ---
      doc.rect(0, 0, pageWidth, 6).fill(primary);

      let logoDrawn = false;
      if (logoPath && fs.existsSync(logoPath)) {
        try {
          doc.image(logoPath, margin, margin - 6, { fit: [110, 38], valign: 'center' });
          logoDrawn = true;
        } catch {
          logoDrawn = false;
        }
      }

      if (!logoDrawn) {
        doc.roundedRect(margin, margin - 4, 34, 34, 7).fill(primary);
        doc
          .fillColor('#FFFFFF')
          .font(fonts.bold)
          .fontSize(14)
          .text(branding.companyName.slice(0, 2).toUpperCase(), margin, margin + 6, {
            width: 34,
            align: 'center',
          });
      }

      doc
        .fillColor(primary)
        .font(fonts.bold)
        .fontSize(16)
        .text(truncate(branding.companyName, 40), logoDrawn ? margin + 120 : margin + 44, margin + 2, {
          width: contentWidth * 0.52,
        });

      const metaW = contentWidth * 0.46;
      const metaX = margin + contentWidth - metaW;
      doc
        .fillColor(textDark)
        .font(fonts.bold)
        .fontSize(12)
        .text(truncate(data.datasetName, 50), metaX, margin - 2, { width: metaW, align: 'right' });
      doc
        .fillColor(textMuted)
        .font(fonts.regular)
        .fontSize(8.5)
        .text(`${data.totalRows.toLocaleString()} rows • ${data.columnCount} columns`, metaX, margin + 14, {
          width: metaW,
          align: 'right',
        })
        .text(`Source: ${truncate(data.sourceFileName, 36)}`, metaX, margin + 26, { width: metaW, align: 'right' });

      let y = margin + 48;
      doc.strokeColor(borderColor).lineWidth(1).moveTo(margin, y).lineTo(margin + contentWidth, y).stroke();
      y += 16;

      const ensureSpace = (needed: number) => {
        if (y + needed > maxY) {
          doc.addPage();
          doc.rect(0, 0, pageWidth, 4).fill(primary);
          y = margin;
        }
      };

      const drawWidgetHeading = (title: string) => {
        doc.fillColor(primary).font(fonts.bold).fontSize(11).text(truncate(title, 70), margin, y);
        y += 15;
        doc.strokeColor(accent).lineWidth(1.5).moveTo(margin, y - 2).lineTo(margin + 32, y - 2).stroke();
        y += 6;
      };

      const visibleWidgets: ReportWidgetConfig[] = layout.widgets.filter((w) => w.visible !== false);
      const dsAnalytics = data.analytics;

      for (const widget of visibleWidgets) {
        if (widget.type === 'dynamic_kpi_summary') {
          ensureSpace(92);
          drawWidgetHeading(widget.title);
          const gap = 10;
          const cw = (contentWidth - gap * 3) / 4;
          const ch = 54;
          const ds = dsAnalytics?.dataset;
          const kpis = [
            { label: 'Total Records', value: (ds?.totalRecords ?? data.totalRows).toLocaleString() },
            { label: 'Columns', value: String(ds?.totalColumns ?? data.columnCount) },
            { label: 'Completeness', value: ds ? `${ds.completenessPercent.toFixed(1)}%` : '—' },
            { label: 'Missing Values', value: ds ? ds.totalMissingValues.toLocaleString() : '—' },
          ];
          kpis.forEach((kpi, i) => {
            const x = margin + i * (cw + gap);
            doc.roundedRect(x, y, cw, ch, 6).fillAndStroke(cardBg, borderColor);
            doc.rect(x, y, 3, ch).fill(i % 2 === 0 ? primary : accent);
            doc.fillColor(textMuted).font(fonts.regular).fontSize(7.5).text(kpi.label, x + 10, y + 11, { width: cw - 16 });
            doc.fillColor(textDark).font(fonts.bold).fontSize(12.5).text(kpi.value, x + 10, y + 27, {
              width: cw - 16,
              ellipsis: true,
            });
          });
          y += ch + 18;
          continue;
        }

        if (widget.type === 'dynamic_formula_summary') {
          const formulas = data.formulas || [];
          if (formulas.length === 0) continue;
          const boxH = 30 + formulas.length * 22;
          ensureSpace(boxH + 30);
          drawWidgetHeading(widget.title);

          const cols = [0.24, 0.44, 0.16, 0.16].map((p) => contentWidth * p);
          const headers = ['Metric', 'Expression', 'Type', 'Errors'];
          doc.rect(margin, y, contentWidth, 21).fill(primary);
          let tx = margin;
          headers.forEach((h, i) => {
            doc.fillColor('#FFFFFF').font(fonts.bold).fontSize(8).text(h, tx + 6, y + 7, {
              width: cols[i] - 12,
              align: i === 3 ? 'right' : 'left',
            });
            tx += cols[i];
          });
          y += 21;

          formulas.forEach((f, idx) => {
            const rh = 20;
            ensureSpace(rh + 8);
            if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(cardBg);
            const colMeta = data.schemaColumns?.find((c) => c.formulaId === f.id);
            const errCount = data.formulaSummary?.errorsByMetric?.[f.id] || 0;
            const vals = [
              truncate(f.name, 22),
              truncate(f.expression, 46),
              colMeta?.selectedType || '—',
              errCount.toLocaleString(),
            ];
            let cx = margin;
            vals.forEach((v, i) => {
              doc.fillColor(textDark).font(i === 1 ? 'Courier' : fonts.regular).fontSize(7.5).text(v, cx + 6, y + 6, {
                width: cols[i] - 12,
                align: i === 3 ? 'right' : 'left',
                ellipsis: true,
              });
              cx += cols[i];
            });
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
            y += rh;
          });
          y += 16;
          continue;
        }

        if (widget.type === 'dynamic_numeric_stats') {
          const colId = widget.config?.columnId;
          const numStat =
            (colId ? dsAnalytics?.numeric.find((n) => n.columnId === colId) : undefined) ||
            dsAnalytics?.numeric[0];
          if (!numStat) continue;

          ensureSpace(190);
          drawWidgetHeading(widget.title);
          const statsH = 42;
          const gap = 6;
          const sw = (contentWidth - gap * 5) / 6;
          const items = [
            { label: 'Min', val: fmtNum(numStat.min) },
            { label: 'Max', val: fmtNum(numStat.max) },
            { label: 'Sum', val: fmtNum(numStat.sum) },
            { label: 'Mean', val: fmtNum(numStat.mean) },
            { label: 'Median', val: fmtNum(numStat.median) },
            { label: 'Std Dev', val: fmtNum(numStat.stdDev) },
          ];
          items.forEach((st, i) => {
            const sx = margin + i * (sw + gap);
            doc.roundedRect(sx, y, sw, statsH, 5).fillAndStroke(cardBg, borderColor);
            doc.fillColor(textMuted).font(fonts.regular).fontSize(6.5).text(st.label, sx + 6, y + 7, { width: sw - 12 });
            doc.fillColor(textDark).font(fonts.bold).fontSize(8.5).text(st.val, sx + 6, y + 20, {
              width: sw - 12,
              ellipsis: true,
            });
          });
          y += statsH + 8;

          const bins = numStat.histogram || [];
          const boxH = 116;
          doc.roundedRect(margin, y, contentWidth, boxH, 6).fillAndStroke(cardBg, borderColor);
          if (bins.length === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(8.5).text('No histogram bins available.', margin + 16, y + 50);
          } else {
            const maxC = Math.max(1, ...bins.map((b) => b.count));
            const px = margin + 20;
            const py = y + 16;
            const pw = contentWidth - 40;
            const ph = boxH - 42;
            const bw = pw / bins.length;
            bins.forEach((b, i) => {
              const bh = Math.max(2, (b.count / maxC) * ph);
              const bx = px + i * bw + 2;
              doc.roundedRect(bx, py + ph - bh, Math.max(4, bw - 4), bh, 2).fill(i % 2 === 0 ? primary : accent);
              if (bins.length <= 10 || i % 2 === 0) {
                doc.fillColor(textMuted).font(fonts.regular).fontSize(5.5).text(truncate(b.label, 12), bx - 2, py + ph + 5, {
                  width: Math.max(16, bw),
                  align: 'center',
                });
              }
            });
          }
          y += boxH + 16;
          continue;
        }

        if (widget.type === 'dynamic_categorical_chart') {
          const colId = widget.config?.columnId;
          const catStat =
            (colId ? dsAnalytics?.categorical.find((c) => c.columnId === colId) : undefined) ||
            dsAnalytics?.categorical[0];
          if (!catStat) continue;

          const items = catStat.topValues.slice(0, 8);
          const boxH = 30 + Math.max(1, items.length) * 19;
          ensureSpace(boxH + 30);
          drawWidgetHeading(widget.title);
          doc.roundedRect(margin, y, contentWidth, boxH, 6).fillAndStroke(cardBg, borderColor);

          if (items.length === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(8.5).text('No categorical values available.', margin + 16, y + 18);
          } else {
            const maxVal = Math.max(1, ...items.map((it) => it.count));
            const labelW = 140;
            const valW = 86;
            const barAreaW = contentWidth - labelW - valW - 44;
            let ry = y + 14;
            items.forEach((item) => {
              const bw = Math.max(2, (item.count / maxVal) * barAreaW);
              doc.fillColor(textDark).font(fonts.regular).fontSize(7.5).text(truncate(item.value, 26), margin + 12, ry + 2, {
                width: labelW,
                ellipsis: true,
              });
              const bx = margin + 12 + labelW + 8;
              doc.roundedRect(bx, ry + 1, barAreaW, 11, 2).fill(borderColor);
              doc.roundedRect(bx, ry + 1, bw, 11, 2).fill(primary);
              doc
                .fillColor(textMuted)
                .font(fonts.regular)
                .fontSize(7.5)
                .text(`${item.count.toLocaleString()} (${item.percent.toFixed(1)}%)`, bx + barAreaW + 8, ry + 2, {
                  width: valW,
                  align: 'right',
                });
              ry += 19;
            });
          }
          y += boxH + 16;
          continue;
        }

        if (widget.type === 'dynamic_date_trend_chart') {
          const colId = widget.config?.columnId;
          const dateStat =
            (colId ? dsAnalytics?.dates.find((d) => d.columnId === colId) : undefined) ||
            dsAnalytics?.dates[0];
          if (!dateStat) continue;

          ensureSpace(190);
          drawWidgetHeading(widget.title);
          const boxH = 152;
          doc.roundedRect(margin, y, contentWidth, boxH, 6).fillAndStroke(cardBg, borderColor);

          const buckets = dateStat.buckets || [];
          if (buckets.length === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(9).text('No time-series date buckets available.', margin + 16, y + 66);
            y += boxH + 16;
            continue;
          }

          const px = margin + 40;
          const py = y + 20;
          const pw = contentWidth - 60;
          const ph = boxH - 52;
          const maxCount = Math.max(1, ...buckets.map((b) => b.count));

          for (let g = 0; g <= 2; g++) {
            const gy = py + (g / 2) * ph;
            const tick = Math.round(maxCount * (1 - g / 2));
            doc.strokeColor(borderColor).lineWidth(0.5).moveTo(px, gy).lineTo(px + pw, gy).stroke();
            doc.fillColor(textMuted).font(fonts.regular).fontSize(6.5).text(tick.toLocaleString(), margin + 4, gy - 4, {
              width: 32,
              align: 'right',
            });
          }

          const stepX = buckets.length > 1 ? pw / (buckets.length - 1) : 0;
          const coords = buckets.map((b, i) => ({
            x: buckets.length > 1 ? px + i * stepX : px + pw / 2,
            y: py + ph - (b.count / maxCount) * ph,
            label: b.label,
          }));

          if (widget.config?.chartStyle !== 'line' && coords.length > 1) {
            doc.save();
            doc.moveTo(coords[0].x, py + ph);
            coords.forEach((pt) => doc.lineTo(pt.x, pt.y));
            doc.lineTo(coords[coords.length - 1].x, py + ph).closePath();
            doc.fillOpacity(0.14).fill(accent).fillOpacity(1);
            doc.restore();
          }

          doc.strokeColor(accent).lineWidth(1.8);
          coords.forEach((pt, i) => {
            if (i === 0) doc.moveTo(pt.x, pt.y);
            else doc.lineTo(pt.x, pt.y);
          });
          doc.stroke();

          const labelStep = Math.max(1, Math.ceil(coords.length / 6));
          coords.forEach((pt, i) => {
            doc.circle(pt.x, pt.y, 2.2).fill(primary);
            if (i % labelStep === 0 || i === coords.length - 1) {
              doc.fillColor(textMuted).font(fonts.regular).fontSize(6).text(truncate(pt.label, 10), pt.x - 18, py + ph + 6, {
                width: 36,
                align: 'center',
              });
            }
          });

          doc
            .fillColor(textMuted)
            .font(fonts.regular)
            .fontSize(6.5)
            .text(`${dateStat.earliest || '—'} to ${dateStat.latest || '—'} (${dateStat.granularity})`, px, y + boxH - 14, {
              width: pw,
              align: 'right',
            });
          y += boxH + 16;
          continue;
        }

        if (widget.type === 'dynamic_data_preview') {
          const limit = widget.config?.limit ?? 10;
          const headers = data.headers.slice(0, 7);
          const origHeaders = data.originalHeaders.slice(0, 7);
          const rows = data.previewRows.slice(0, limit);
          ensureSpace(72);
          drawWidgetHeading(widget.title);

          if (headers.length === 0) {
            doc.fillColor(textMuted).font(fonts.regular).fontSize(8.5).text('No columns available for preview.', margin + 8, y + 6);
            y += 24;
            continue;
          }

          const colW = contentWidth / headers.length;
          const drawHeader = () => {
            doc.rect(margin, y, contentWidth, 21).fill(primary);
            origHeaders.forEach((h, i) => {
              doc.fillColor('#FFFFFF').font(fonts.bold).fontSize(7.5).text(truncate(h, 18), margin + i * colW + 4, y + 7, {
                width: colW - 8,
                ellipsis: true,
              });
            });
            y += 21;
          };

          drawHeader();
          if (rows.length === 0) {
            doc.rect(margin, y, contentWidth, 24).fill(cardBg);
            doc.fillColor(textMuted).font(fonts.regular).fontSize(8.5).text('No records found.', margin + 8, y + 8);
            y += 24;
          } else {
            rows.forEach((row, idx) => {
              const rh = 19;
              if (y + rh > maxY) {
                doc.addPage();
                doc.rect(0, 0, pageWidth, 4).fill(primary);
                y = margin;
                drawHeader();
              }
              if (idx % 2 === 1) doc.rect(margin, y, contentWidth, rh).fill(cardBg);
              headers.forEach((key, i) => {
                const raw = row[key];
                const text = raw === undefined || raw === null || raw === '' ? '—' : String(raw);
                doc.fillColor(textDark).font(fonts.regular).fontSize(7).text(truncate(text, 22), margin + i * colW + 4, y + 6, {
                  width: colW - 8,
                  ellipsis: true,
                });
              });
              doc.strokeColor(borderColor).lineWidth(0.5).moveTo(margin, y + rh).lineTo(margin + contentWidth, y + rh).stroke();
              y += rh;
            });
          }
          if (data.headers.length > headers.length) {
            doc
              .fillColor(textMuted)
              .font(fonts.regular)
              .fontSize(7)
              .text(`Showing first ${headers.length} of ${data.headers.length} columns.`, margin, y + 4);
            y += 14;
          }
          y += 16;
          continue;
        }

        if (widget.type === 'executive_notes') {
          const text = widget.config?.text?.trim() || 'No executive notes provided.';
          doc.font(fonts.regular).fontSize(9);
          const textH = doc.heightOfString(text, { width: contentWidth - 28 });
          const boxH = Math.max(40, textH + 22);
          ensureSpace(boxH + 30);
          drawWidgetHeading(widget.title);
          doc.roundedRect(margin, y, contentWidth, boxH, 5).fillAndStroke(cardBg, borderColor);
          doc.rect(margin, y, 4, boxH).fill(accent);
          doc.fillColor(textDark).font(fonts.regular).fontSize(9).text(text, margin + 14, y + 11, {
            width: contentWidth - 28,
          });
          y += boxH + 16;
        }
      }

      // --- Branded Footer ---
      const pageCount = doc.bufferedPageRange().count;
      for (let i = 0; i < pageCount; i++) {
        doc.switchToPage(i);
        doc.strokeColor(borderColor).lineWidth(0.75).moveTo(margin, footerLineY).lineTo(margin + contentWidth, footerLineY).stroke();
        const parts: string[] = [];
        if (branding.footerText) parts.push(truncate(branding.footerText, 60));
        if (theme.showPageNumbers) parts.push(`Page ${i + 1} of ${pageCount}`);
        doc
          .fillColor(textMuted)
          .font(fonts.regular)
          .fontSize(8)
          .text(parts.join('  •  '), margin, footerTextY, { width: contentWidth, align: 'center' });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
