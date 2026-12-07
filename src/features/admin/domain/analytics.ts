import type { Locale } from '../../../i18n/locale';
import type { AdminUser, PlatformOrder } from './admin';

/**
 * Platform analytics — pure aggregations over the orders/users the Super
 * Admin endpoints already return. Definitions stay honest:
 * - "sales" counts every non-cancelled order;
 * - "revenue" sums totals of delivered orders only;
 * - everything is computed from the fetched sample, and screens label the
 *   sample size instead of pretending to be a full-history warehouse.
 */

export interface StoreSales {
  storeId: string;
  storeNameAr: string | null;
  storeNameEn: string | null;
  ordersCount: number;
  deliveredCount: number;
  revenue: number;
  averageOrderValue: number | null;
  lastOrderAt: string | null;
}

export function storeSalesName(sales: StoreSales, locale: Locale): string {
  return (locale === 'ar' ? sales.storeNameAr || sales.storeNameEn : sales.storeNameEn || sales.storeNameAr) ?? sales.storeId;
}

export function isRevenueOrder(order: PlatformOrder): boolean {
  return order.status === 'delivered';
}

export function isSaleOrder(order: PlatformOrder): boolean {
  return order.status !== 'cancelled';
}

export function summarizeStoreSales(orders: readonly PlatformOrder[]): StoreSales[] {
  const byStore = new Map<string, StoreSales & { revenueOrders: number }>();
  for (const order of orders) {
    if (!order.storeId || !isSaleOrder(order)) continue;
    const row = byStore.get(order.storeId) ?? {
      storeId: order.storeId,
      storeNameAr: order.storeNameAr,
      storeNameEn: order.storeNameEn,
      ordersCount: 0,
      deliveredCount: 0,
      revenue: 0,
      averageOrderValue: null,
      lastOrderAt: null,
      revenueOrders: 0,
    };
    row.ordersCount += 1;
    if (isRevenueOrder(order)) {
      row.deliveredCount += 1;
      row.revenue += order.total;
      row.revenueOrders += 1;
    }
    if (order.createdAt && (!row.lastOrderAt || order.createdAt > row.lastOrderAt)) {
      row.lastOrderAt = order.createdAt;
    }
    if (!row.storeNameAr && order.storeNameAr) row.storeNameAr = order.storeNameAr;
    if (!row.storeNameEn && order.storeNameEn) row.storeNameEn = order.storeNameEn;
    byStore.set(order.storeId, row);
  }
  return [...byStore.values()]
    .map((row) => ({
      ...row,
      averageOrderValue: row.revenueOrders > 0 ? row.revenue / row.revenueOrders : null,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.ordersCount - a.ordersCount);
}

export interface ItemSales {
  nameAr: string | null;
  nameEn: string | null;
  quantity: number;
  revenue: number;
  ordersCount: number;
}

export function itemSalesName(item: ItemSales, locale: Locale): string {
  return (locale === 'ar' ? item.nameAr || item.nameEn : item.nameEn || item.nameAr) ?? '—';
}

/** Most-ordered items across the given orders (cancelled orders excluded). */
export function topOrderedItems(orders: readonly PlatformOrder[], limit = 5): ItemSales[] {
  const byItem = new Map<string, ItemSales>();
  for (const order of orders) {
    if (!isSaleOrder(order)) continue;
    const seenInOrder = new Set<string>();
    for (const line of order.lines) {
      const key = (line.nameEn ?? line.nameAr ?? '').trim().toLowerCase();
      if (!key) continue;
      const row = byItem.get(key) ?? {
        nameAr: line.nameAr,
        nameEn: line.nameEn,
        quantity: 0,
        revenue: 0,
        ordersCount: 0,
      };
      row.quantity += line.quantity;
      row.revenue += line.lineTotal ?? (line.unitPrice !== null ? line.unitPrice * line.quantity : 0);
      if (!seenInOrder.has(key)) {
        row.ordersCount += 1;
        seenInOrder.add(key);
      }
      byItem.set(key, row);
    }
  }
  return [...byItem.values()]
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, limit);
}

/** Single-store rollup used by the store details "sales" tab. */
export function storeSalesSummary(orders: readonly PlatformOrder[]): {
  ordersCount: number;
  deliveredCount: number;
  revenue: number;
  averageOrderValue: number | null;
  commissionEarned: number;
} {
  const sales = orders.filter(isSaleOrder);
  const delivered = sales.filter(isRevenueOrder);
  const revenue = delivered.reduce((sum, order) => sum + order.total, 0);
  return {
    ordersCount: sales.length,
    deliveredCount: delivered.length,
    revenue,
    averageOrderValue: delivered.length > 0 ? revenue / delivered.length : null,
    commissionEarned: sales.reduce((sum, order) => sum + (order.commissionAmount ?? 0), 0),
  };
}

const DAY_MS = 86_400_000;

export function countUsersSince(users: readonly AdminUser[], days: number, now = Date.now()): number {
  const cutoff = now - days * DAY_MS;
  return users.filter((user) => {
    if (!user.createdAt) return false;
    const time = Date.parse(user.createdAt);
    return Number.isFinite(time) && time >= cutoff;
  }).length;
}

/** Newest accounts first; accounts without a parseable date go last. */
export function newestUsers(users: readonly AdminUser[], limit = 5): AdminUser[] {
  return [...users]
    .sort((a, b) => {
      const timeA = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
      const timeB = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
      if (Number.isFinite(timeA) && Number.isFinite(timeB)) return timeB - timeA;
      if (Number.isFinite(timeB)) return 1;
      if (Number.isFinite(timeA)) return -1;
      return 0;
    })
    .slice(0, limit);
}

export function countOrdersToday(orders: readonly PlatformOrder[], now = new Date()): number {
  const todayKey = now.toDateString();
  return orders.filter(
    (order) => order.createdAt && new Date(order.createdAt).toDateString() === todayKey,
  ).length;
}
