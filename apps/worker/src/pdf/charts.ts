import PDFDocument from 'pdfkit';
import { ChartSpec } from 'shared';

const COLORS = {
  primary: '#2563EB',
  primaryLight: '#93C5FD',
  emerald: '#059669',
  amber: '#D97706',
  slate: '#1E293B',
  muted: '#64748B',
  grid: '#E2E8F0',
  bg: '#F8FAFC',
  border: '#CBD5E1',
};

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function fmtCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(val / 1_000).toFixed(1)}k`;
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(1);
}

/**
 * Returns the vertical height needed to draw the given chart spec.
 */
export function getChartHeight(chart: ChartSpec): number {
  switch (chart.type) {
    case 'completeness':
      return 64;
    case 'bar':
      return 42 + Math.max(2, chart.entries.length) * 20;
    case 'histogram':
    case 'line':
    case 'scatter':
      return 165;
    default:
      return 100;
  }
}

/**
 * Renders a native vector chart into a PDFKit document inside [x, y, width].
 * Returns the next Y coordinate below the chart.
 */
export function drawChart(
  doc: PDFKit.PDFDocument,
  chart: ChartSpec,
  x: number,
  y: number,
  width: number
): number {
  const boxHeight = getChartHeight(chart);

  // Subtle card container
  doc.roundedRect(x, y, width, boxHeight, 6).fillAndStroke(COLORS.bg, COLORS.grid);

  // Chart title
  doc
    .fillColor(COLORS.slate)
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .text(truncate(chart.title, 78), x + 12, y + 10, { width: width - 24 });

  const innerX = x + 14;
  const innerW = width - 28;

  if (chart.type === 'completeness') {
    const barY = y + 32;
    const barH = 14;
    const clamped = Math.max(0, Math.min(100, chart.percent));
    const fillW = (clamped / 100) * innerW;

    doc.roundedRect(innerX, barY, innerW, barH, 4).fill(COLORS.grid);
    if (fillW > 0) {
      const barColor = clamped >= 90 ? COLORS.emerald : clamped >= 70 ? COLORS.primary : COLORS.amber;
      doc.roundedRect(innerX, barY, Math.max(4, fillW), barH, 4).fill(barColor);
    }
    doc
      .fillColor(COLORS.muted)
      .font('Helvetica')
      .fontSize(8)
      .text(
        `${clamped.toFixed(1)}% complete  (${(chart.totalCells - chart.missingValues).toLocaleString()} / ${chart.totalCells.toLocaleString()} populated cells, ${chart.missingValues.toLocaleString()} missing)`,
        innerX,
        barY + 18,
        { width: innerW }
      );
    return y + boxHeight + 12;
  }

  if (chart.type === 'bar') {
    const labelW = Math.min(150, innerW * 0.34);
    const valW = 68;
    const barAreaW = Math.max(40, innerW - labelW - valW - 12);
    const maxVal = Math.max(1, ...chart.entries.map((e) => e.count));
    let rowY = y + 30;

    chart.entries.forEach((entry) => {
      const barW = Math.max(2, (entry.count / maxVal) * barAreaW);
      doc
        .fillColor(COLORS.slate)
        .font('Helvetica')
        .fontSize(7.5)
        .text(truncate(entry.value, 28), innerX, rowY + 2, {
          width: labelW,
          ellipsis: true,
        });

      const barX = innerX + labelW + 6;
      doc.roundedRect(barX, rowY + 1, barAreaW, 11, 2).fill(COLORS.grid);
      doc.roundedRect(barX, rowY + 1, barW, 11, 2).fill(COLORS.primary);

      doc
        .fillColor(COLORS.muted)
        .font('Helvetica')
        .fontSize(7.5)
        .text(
          `${entry.count.toLocaleString()} (${entry.percent.toFixed(1)}%)`,
          barX + barAreaW + 6,
          rowY + 2,
          { width: valW, align: 'right' }
        );

      rowY += 20;
    });
    return y + boxHeight + 12;
  }

  if (chart.type === 'histogram') {
    const plotX = innerX + 32;
    const plotY = y + 32;
    const plotW = innerW - 42;
    const plotH = boxHeight - 66;
    const maxCount = Math.max(1, ...chart.bins.map((b) => b.count));

    // Horizontal gridlines
    for (let g = 0; g <= 2; g++) {
      const gy = plotY + (g / 2) * plotH;
      const tickVal = Math.round(maxCount * (1 - g / 2));
      doc.strokeColor(COLORS.grid).lineWidth(0.5).moveTo(plotX, gy).lineTo(plotX + plotW, gy).stroke();
      doc
        .fillColor(COLORS.muted)
        .font('Helvetica')
        .fontSize(6.5)
        .text(String(tickVal), innerX, gy - 4, { width: 28, align: 'right' });
    }

    const gap = 8;
    const binW = Math.max(8, (plotW - gap * (chart.bins.length - 1)) / chart.bins.length);
    chart.bins.forEach((bin, i) => {
      const bx = plotX + i * (binW + gap);
      const bh = Math.max(bin.count > 0 ? 2 : 0, (bin.count / maxCount) * plotH);
      const by = plotY + plotH - bh;
      if (bh > 0) {
        doc.rect(bx, by, binW, bh).fill(COLORS.primary);
      }
      doc
        .fillColor(COLORS.slate)
        .font('Helvetica')
        .fontSize(6.5)
        .text(String(bin.count), bx, Math.max(plotY - 10, by - 9), {
          width: binW,
          align: 'center',
        });
      doc
        .fillColor(COLORS.muted)
        .font('Helvetica')
        .fontSize(6)
        .text(truncate(bin.label, 14), bx - 2, plotY + plotH + 5, {
          width: binW + 4,
          align: 'center',
        });
    });

    return y + boxHeight + 12;
  }

  if (chart.type === 'line') {
    const plotX = innerX + 32;
    const plotY = y + 32;
    const plotW = innerW - 44;
    const plotH = boxHeight - 66;
    const maxCount = Math.max(1, ...chart.points.map((p) => p.count));

    for (let g = 0; g <= 2; g++) {
      const gy = plotY + (g / 2) * plotH;
      const tickVal = Math.round(maxCount * (1 - g / 2));
      doc.strokeColor(COLORS.grid).lineWidth(0.5).moveTo(plotX, gy).lineTo(plotX + plotW, gy).stroke();
      doc
        .fillColor(COLORS.muted)
        .font('Helvetica')
        .fontSize(6.5)
        .text(String(tickVal), innerX, gy - 4, { width: 28, align: 'right' });
    }

    const stepX = chart.points.length > 1 ? plotW / (chart.points.length - 1) : 0;
    const coords = chart.points.map((p, i) => ({
      px: plotX + i * stepX,
      py: plotY + plotH - (p.count / maxCount) * plotH,
      label: p.label,
      count: p.count,
    }));

    // Line stroke
    doc.strokeColor(COLORS.emerald).lineWidth(1.8);
    coords.forEach((pt, i) => {
      if (i === 0) doc.moveTo(pt.px, pt.py);
      else doc.lineTo(pt.px, pt.py);
    });
    doc.stroke();

    // Data points & labels (skip some x-labels if crowded)
    const labelStep = Math.max(1, Math.ceil(coords.length / 6));
    coords.forEach((pt, i) => {
      doc.circle(pt.px, pt.py, 2.5).fill(COLORS.emerald);
      if (i % labelStep === 0 || i === coords.length - 1) {
        doc
          .fillColor(COLORS.muted)
          .font('Helvetica')
          .fontSize(6)
          .text(truncate(pt.label, 10), pt.px - 20, plotY + plotH + 5, {
            width: 40,
            align: 'center',
          });
      }
    });

    return y + boxHeight + 12;
  }

  if (chart.type === 'scatter') {
    const plotX = innerX + 36;
    const plotY = y + 30;
    const plotW = innerW - 48;
    const plotH = boxHeight - 64;

    const xs = chart.points.map((p) => p.x);
    const ys = chart.points.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;

    // Axes box
    doc.rect(plotX, plotY, plotW, plotH).strokeColor(COLORS.border).lineWidth(0.75).stroke();

    // Y ticks
    doc
      .fillColor(COLORS.muted)
      .font('Helvetica')
      .fontSize(6.5)
      .text(fmtCompact(maxY), innerX, plotY - 2, { width: 32, align: 'right' })
      .text(fmtCompact(minY), innerX, plotY + plotH - 6, { width: 32, align: 'right' });

    // X ticks
    doc
      .text(fmtCompact(minX), plotX, plotY + plotH + 4, { width: 45, align: 'left' })
      .text(fmtCompact(maxX), plotX + plotW - 45, plotY + plotH + 4, { width: 45, align: 'right' })
      .text(
        `${truncate(chart.xLabel, 24)} (X) vs ${truncate(chart.yLabel, 24)} (Y)  •  ${chart.points.length} sampled point(s)`,
        plotX,
        plotY + plotH + 14,
        { width: plotW, align: 'center' }
      );

    chart.points.forEach((p) => {
      const px = plotX + 4 + ((p.x - minX) / spanX) * (plotW - 8);
      const py = plotY + plotH - 4 - ((p.y - minY) / spanY) * (plotH - 8);
      doc.circle(px, py, 2.2).fillOpacity(0.75).fill(COLORS.primary).fillOpacity(1);
    });

    return y + boxHeight + 12;
  }

  return y + boxHeight + 12;
}
