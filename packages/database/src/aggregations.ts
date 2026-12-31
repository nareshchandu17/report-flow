import { prisma } from './client';
import { ReportData, ReportAnalyticsData } from 'shared';

export const generateSalesSummary = async (fromDate: Date, toDate: Date, datasetId: string): Promise<ReportData> => {
  const dataset = await prisma.dataset.findUnique({
    where: { id: datasetId }
  });

  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }

  const result = await prisma.order.aggregate({
    where: {
      datasetId,
      createdAt: { gte: fromDate, lte: toDate }
    },
    _sum: { amount: true },
    _count: { _all: true }
  });

  const completedResult = await prisma.order.aggregate({
    where: {
      datasetId,
      createdAt: { gte: fromDate, lte: toDate },
      status: 'COMPLETED'
    },
    _count: { _all: true }
  });

  const totalRevenue = result._sum.amount || 0;
  const totalOrders = result._count._all || 0;
  const completedOrders = completedResult._count._all || 0;
  const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

  // Daily revenue aggregation
  const dailyData = await prisma.$queryRaw<any[]>`
    SELECT 
      DATE(
        CASE 
          WHEN typeof("createdAt") = 'integer' THEN "createdAt" / 1000 
          ELSE "createdAt" 
        END,
        CASE 
          WHEN typeof("createdAt") = 'integer' THEN 'unixepoch' 
          ELSE '+0 days' 
        END
      ) as "Date",
      COUNT(*) as "Orders",
      SUM(amount) as "Revenue"
    FROM "Order"
    WHERE "datasetId" = ${datasetId} AND "createdAt" >= ${fromDate} AND "createdAt" <= ${toDate}
    GROUP BY "Date"
    ORDER BY "Date" ASC
  `;

  return {
    title: 'Sales Performance Report',
    dateRange: `${fromDate.toLocaleDateString()} - ${toDate.toLocaleDateString()}`,
    datasetName: dataset.name,
    currency: dataset.currency,
    metrics: {
      totalRevenue,
      totalOrders,
      avgOrderValue,
      completedOrders
    },
    tableData: dailyData.map((d: any) => ({
      Date: typeof d.Date === 'string'
        ? d.Date
        : d.Date instanceof Date
          ? d.Date.toISOString().split('T')[0]
          : String(d.Date || ''),
      Orders: Number(d.Orders || 0),
      Revenue: Number(d.Revenue || 0)
    }))
  };
};

export const generateOrderAnalytics = async (fromDate: Date, toDate: Date, datasetId: string): Promise<ReportData> => {
  const dataset = await prisma.dataset.findUnique({
    where: { id: datasetId }
  });

  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }

  const result = await prisma.order.aggregate({
    where: {
      datasetId,
      createdAt: { gte: fromDate, lte: toDate }
    },
    _sum: { amount: true },
    _count: { _all: true }
  });

  const completedResult = await prisma.order.aggregate({
    where: {
      datasetId,
      createdAt: { gte: fromDate, lte: toDate },
      status: 'COMPLETED'
    },
    _count: { _all: true }
  });

  const statusData = await prisma.$queryRaw<any[]>`
    SELECT 
      status, 
      COUNT(*) as "count", 
      SUM(amount) as "amount"
    FROM "Order"
    WHERE "datasetId" = ${datasetId} AND "createdAt" >= ${fromDate} AND "createdAt" <= ${toDate}
    GROUP BY status
    ORDER BY "count" DESC
  `;

  return {
    title: 'Order Analytics Report',
    dateRange: `${fromDate.toLocaleDateString()} - ${toDate.toLocaleDateString()}`,
    datasetName: dataset.name,
    currency: dataset.currency,
    metrics: {
      totalRevenue: result._sum.amount || 0,
      totalOrders: result._count._all || 0,
      avgOrderValue: result._count._all ? (result._sum.amount || 0) / result._count._all : 0,
      completedOrders: completedResult._count._all || 0
    },
    tableData: statusData.map((d: any) => ({
      status: d.status,
      count: Number(d.count),
      amount: Number(d.amount)
    }))
  };
};

/**
 * Multi-chart analytics payload strictly scoped to datasetId + userId.
 * Shared by both the live /builder preview dashboard and PDFKit worker rendering.
 */
export const generateReportAnalytics = async (
  datasetId: string,
  userId: string,
  options?: { fromDate?: Date; toDate?: Date; topOrdersLimit?: number }
): Promise<ReportAnalyticsData> => {
  const dataset = await prisma.dataset.findFirst({
    where: { id: datasetId, userId },
  });

  if (!dataset) {
    throw new Error(`Dataset not found or access denied: ${datasetId}`);
  }

  const whereOrder: any = { datasetId };
  if (options?.fromDate || options?.toDate) {
    whereOrder.createdAt = {};
    if (options.fromDate) whereOrder.createdAt.gte = options.fromDate;
    if (options.toDate) whereOrder.createdAt.lte = options.toDate;
  }

  const [agg, completedAgg, statusRows, categoryRows, topOrderRows] = await Promise.all([
    prisma.order.aggregate({
      where: whereOrder,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.order.aggregate({
      where: { ...whereOrder, status: 'COMPLETED' },
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ['status'],
      where: whereOrder,
      _count: { _all: true },
      _sum: { amount: true },
      orderBy: { _count: { status: 'desc' } },
    }),
    prisma.order.groupBy({
      by: ['customerName'],
      where: whereOrder,
      _count: { _all: true },
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: 10,
    }),
    prisma.order.findMany({
      where: whereOrder,
      orderBy: { amount: 'desc' },
      take: Math.max(1, Math.min(50, options?.topOrdersLimit ?? 10)),
      select: { id: true, customerName: true, amount: true, status: true, createdAt: true },
    }),
  ]);

  const dailyRows = options?.fromDate && options?.toDate
    ? await prisma.$queryRaw<any[]>`
        SELECT
          DATE(
            CASE
              WHEN typeof("createdAt") = 'integer' THEN "createdAt" / 1000
              ELSE "createdAt"
            END,
            CASE
              WHEN typeof("createdAt") = 'integer' THEN 'unixepoch'
              ELSE '+0 days'
            END
          ) as "Date",
          COUNT(*) as "Orders",
          SUM(amount) as "Revenue"
        FROM "Order"
        WHERE "datasetId" = ${datasetId} AND "createdAt" >= ${options.fromDate} AND "createdAt" <= ${options.toDate}
        GROUP BY "Date"
        ORDER BY "Date" ASC
      `
    : await prisma.$queryRaw<any[]>`
        SELECT
          DATE(
            CASE
              WHEN typeof("createdAt") = 'integer' THEN "createdAt" / 1000
              ELSE "createdAt"
            END,
            CASE
              WHEN typeof("createdAt") = 'integer' THEN 'unixepoch'
              ELSE '+0 days'
            END
          ) as "Date",
          COUNT(*) as "Orders",
          SUM(amount) as "Revenue"
        FROM "Order"
        WHERE "datasetId" = ${datasetId}
        GROUP BY "Date"
        ORDER BY "Date" ASC
      `;

  const totalRevenue = Number(agg._sum.amount || 0);
  const totalOrders = Number(agg._count._all || 0);
  const completedOrders = Number(completedAgg._count._all || 0);
  const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const completionRate = totalOrders > 0 ? Number(((completedOrders / totalOrders) * 100).toFixed(1)) : 0;

  const dateRange =
    options?.fromDate && options?.toDate
      ? `${options.fromDate.toLocaleDateString()} - ${options.toDate.toLocaleDateString()}`
      : 'All Time';

  return {
    datasetId: dataset.id,
    datasetName: dataset.name,
    currency: dataset.currency,
    dateRange,
    kpis: {
      totalRevenue,
      totalOrders,
      avgOrderValue,
      completedOrders,
      completionRate,
    },
    revenueByDate: dailyRows.map((d: any) => ({
      date:
        typeof d.Date === 'string'
          ? d.Date
          : d.Date instanceof Date
          ? d.Date.toISOString().split('T')[0]
          : String(d.Date || ''),
      orders: Number(d.Orders || 0),
      revenue: Number(d.Revenue || 0),
    })),
    revenueByCategory: categoryRows.map((c) => ({
      category: c.customerName || 'Unknown',
      orders: Number(c._count._all || 0),
      revenue: Number(c._sum.amount || 0),
    })),
    ordersByStatus: statusRows.map((s) => {
      const count = Number(s._count._all || 0);
      return {
        status: s.status || 'UNKNOWN',
        count,
        amount: Number(s._sum.amount || 0),
        percent: totalOrders > 0 ? Number(((count / totalOrders) * 100).toFixed(1)) : 0,
      };
    }),
    topOrders: topOrderRows.map((o) => ({
      id: o.id,
      customerName: o.customerName,
      amount: Number(o.amount),
      status: o.status,
      createdAt: o.createdAt.toISOString(),
    })),
  };
};

export interface StreamedOrderRow {
  id: string;
  customerName: string;
  amount: number;
  status: string;
  createdAt: Date;
}

/**
 * Keyset cursor-based AsyncGenerator over Order rows for a dataset.
 * Uses the composite (datasetId, id) index to avoid OFFSET scans and keep memory flat.
 */
export async function* streamDatasetOrders(
  datasetId: string,
  batchSize = 500,
  options?: { fromDate?: Date; toDate?: Date }
): AsyncGenerator<StreamedOrderRow[], void, undefined> {
  const safeBatchSize = Math.max(1, Math.min(2000, batchSize));
  const where: any = { datasetId };
  if (options?.fromDate || options?.toDate) {
    where.createdAt = {};
    if (options.fromDate) where.createdAt.gte = options.fromDate;
    if (options.toDate) where.createdAt.lte = options.toDate;
  }

  let lastId: string | undefined;

  while (true) {
    const batch = await prisma.order.findMany({
      where,
      orderBy: { id: 'asc' },
      take: safeBatchSize,
      ...(lastId ? { cursor: { id: lastId }, skip: 1 } : {}),
      select: {
        id: true,
        customerName: true,
        amount: true,
        status: true,
        createdAt: true,
      },
    });

    if (batch.length === 0) break;

    yield batch;
    lastId = batch[batch.length - 1].id;

    if (batch.length < safeBatchSize) break;
  }
}

/**
 * Single-pass streaming aggregator over streamDatasetOrders().
 * Maintains only running totals, bounded top-N orders, and grouped maps in RAM.
 */
export async function generateReportAnalyticsStreaming(
  datasetId: string,
  userId: string,
  options?: {
    fromDate?: Date;
    toDate?: Date;
    batchSize?: number;
    topOrdersLimit?: number;
    onBatchProgress?: (info: { rowsProcessed: number; totalRows: number }) => void | Promise<void>;
  }
): Promise<{ analytics: ReportAnalyticsData; rowsProcessed: number }> {
  const dataset = await prisma.dataset.findFirst({
    where: { id: datasetId, userId },
  });

  if (!dataset) {
    throw new Error(`Dataset not found or access denied: ${datasetId}`);
  }

  const whereCount: any = { datasetId };
  if (options?.fromDate || options?.toDate) {
    whereCount.createdAt = {};
    if (options.fromDate) whereCount.createdAt.gte = options.fromDate;
    if (options.toDate) whereCount.createdAt.lte = options.toDate;
  }
  const totalRows = await prisma.order.count({ where: whereCount });

  const topLimit = Math.max(1, Math.min(50, options?.topOrdersLimit ?? 10));
  const batchSize = options?.batchSize ?? 500;

  let rowsProcessed = 0;
  let totalRevenue = 0;
  let completedOrders = 0;

  const dateMap = new Map<string, { orders: number; revenue: number }>();
  const categoryMap = new Map<string, { orders: number; revenue: number }>();
  const statusMap = new Map<string, { count: number; amount: number }>();
  const topOrders: StreamedOrderRow[] = [];

  for await (const batch of streamDatasetOrders(datasetId, batchSize, {
    fromDate: options?.fromDate,
    toDate: options?.toDate,
  })) {
    for (const row of batch) {
      rowsProcessed++;
      const amount = Number(row.amount || 0);
      totalRevenue += amount;

      const status = row.status || 'UNKNOWN';
      if (status === 'COMPLETED') completedOrders++;

      const dateKey = row.createdAt.toISOString().slice(0, 10);
      const dEntry = dateMap.get(dateKey);
      if (dEntry) {
        dEntry.orders++;
        dEntry.revenue += amount;
      } else {
        dateMap.set(dateKey, { orders: 1, revenue: amount });
      }

      const catKey = row.customerName || 'Unknown';
      const cEntry = categoryMap.get(catKey);
      if (cEntry) {
        cEntry.orders++;
        cEntry.revenue += amount;
      } else if (categoryMap.size < 5000) {
        categoryMap.set(catKey, { orders: 1, revenue: amount });
      }

      const sEntry = statusMap.get(status);
      if (sEntry) {
        sEntry.count++;
        sEntry.amount += amount;
      } else {
        statusMap.set(status, { count: 1, amount });
      }

      // Bounded sorted insertion for top-N orders (O(topLimit) per qualifying row, fixed RAM)
      if (topOrders.length < topLimit) {
        topOrders.push(row);
        if (topOrders.length === topLimit) {
          topOrders.sort((a, b) => b.amount - a.amount);
        }
      } else if (amount > topOrders[topLimit - 1].amount) {
        topOrders[topLimit - 1] = row;
        for (let i = topLimit - 1; i > 0 && topOrders[i].amount > topOrders[i - 1].amount; i--) {
          const tmp = topOrders[i];
          topOrders[i] = topOrders[i - 1];
          topOrders[i - 1] = tmp;
        }
      }
    }

    if (options?.onBatchProgress) {
      await options.onBatchProgress({ rowsProcessed, totalRows });
    }
  }

  topOrders.sort((a, b) => b.amount - a.amount);

  const avgOrderValue = rowsProcessed > 0 ? totalRevenue / rowsProcessed : 0;
  const completionRate =
    rowsProcessed > 0 ? Number(((completedOrders / rowsProcessed) * 100).toFixed(1)) : 0;

  const dateRange =
    options?.fromDate && options?.toDate
      ? `${options.fromDate.toLocaleDateString()} - ${options.toDate.toLocaleDateString()}`
      : 'All Time';

  const analytics: ReportAnalyticsData = {
    datasetId: dataset.id,
    datasetName: dataset.name,
    currency: dataset.currency,
    dateRange,
    kpis: {
      totalRevenue,
      totalOrders: rowsProcessed,
      avgOrderValue,
      completedOrders,
      completionRate,
    },
    revenueByDate: Array.from(dateMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, val]) => ({ date, orders: val.orders, revenue: val.revenue })),
    revenueByCategory: Array.from(categoryMap.entries())
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .slice(0, 10)
      .map(([category, val]) => ({ category, orders: val.orders, revenue: val.revenue })),
    ordersByStatus: Array.from(statusMap.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .map(([status, val]) => ({
        status,
        count: val.count,
        amount: val.amount,
        percent: rowsProcessed > 0 ? Number(((val.count / rowsProcessed) * 100).toFixed(1)) : 0,
      })),
    topOrders: topOrders.map((o) => ({
      id: o.id,
      customerName: o.customerName,
      amount: Number(o.amount),
      status: o.status,
      createdAt: o.createdAt.toISOString(),
    })),
  };

  return { analytics, rowsProcessed };
}
