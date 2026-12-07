import { orderLineName, type Order } from '../../orders/domain/order';
import { ORDER_STATUSES, type OrderStatus, type OrderType } from '../../orders/domain/orderStatus';

export interface ItemSales {
  key: string;
  nameAr: string | null;
  nameEn: string | null;
  quantity: number;
  revenue: number;
  orders: number;
  /** First menu item id seen for this item (used to resolve its photo). */
  menuItemId: string | null;
}

export interface AddonSales {
  key: string;
  nameAr: string | null;
  nameEn: string | null;
  quantity: number;
  revenue: number;
}

export interface OverviewAnalytics {
  totalOrders: number;
  /** Orders that count toward sales (everything except cancelled). */
  activeOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  inProgressOrders: number;
  todayOrders: number;
  yesterdayOrders: number;
  /** Sum of order totals (items + delivery fees) of non-cancelled orders. */
  totalRevenue: number;
  itemsRevenue: number;
  deliveryRevenue: number;
  averageOrderValue: number | null;
  statusCounts: Record<OrderStatus, number>;
  typeCounts: Record<OrderType, number>;
  /** Revenue per local calendar day, keyed `YYYY-MM-DD` (non-cancelled). */
  revenueByDay: Record<string, number>;
  /** Order counts per local calendar day, keyed `YYYY-MM-DD` (all orders). */
  ordersByDay: Record<string, number>;
  /** Order counts per hour of day (0–23, local time). */
  ordersByHour: number[];
  peakHour: number | null;
  peakHourOrders: number;
  items: ItemSales[];
  bestItem: ItemSales | null;
  /** Least-sold item among items that sold at least once (null if < 2 items). */
  leastItem: ItemSales | null;
  addons: AddonSales[];
  bestAddon: AddonSales | null;
}

export function dayKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function shiftDay(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

/**
 * Real analytics for the Owner's own restaurant, computed purely from its
 * orders (GET /api/Order/GetAll). Cancelled orders never count as sales,
 * but they do count in totals, cancellations, and the hourly distribution.
 */
export function analyzeOrders(orders: readonly Order[], now = new Date()): OverviewAnalytics {
  const statusCounts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as Record<
    OrderStatus,
    number
  >;
  const typeCounts: Record<OrderType, number> = { delivery: 0, pickup: 0, dine_in: 0 };
  const revenueByDay: Record<string, number> = {};
  const ordersByDay: Record<string, number> = {};
  const ordersByHour = Array.from({ length: 24 }, () => 0);
  const itemMap = new Map<string, ItemSales>();
  const addonMap = new Map<string, AddonSales>();

  let totalRevenue = 0;
  let itemsRevenue = 0;
  let deliveryRevenue = 0;

  const todayKey = dayKey(now);
  const yesterdayKey = dayKey(shiftDay(now, -1));

  for (const order of orders) {
    statusCounts[order.status] += 1;
    typeCounts[order.orderType] += 1;

    const created = order.createdAt ? new Date(order.createdAt) : null;
    const validDate = created && Number.isFinite(created.getTime()) ? created : null;
    if (validDate) {
      const key = dayKey(validDate);
      ordersByDay[key] = (ordersByDay[key] ?? 0) + 1;
      ordersByHour[validDate.getHours()] += 1;
    }

    if (order.status === 'cancelled') continue;

    totalRevenue += order.total;
    itemsRevenue += order.subtotal ?? order.total;
    deliveryRevenue += order.deliveryFee ?? 0;
    if (validDate) {
      const key = dayKey(validDate);
      revenueByDay[key] = (revenueByDay[key] ?? 0) + order.total;
    }

    for (const line of order.lines) {
      const displayName = orderLineName(line, 'en') || line.name;
      const key = (line.nameEn || line.nameAr || displayName || 'item').trim().toLowerCase();
      const existing = itemMap.get(key);
      const revenue = (line.unitPrice ?? 0) * line.quantity;
      if (existing) {
        existing.quantity += line.quantity;
        existing.revenue += revenue;
        existing.orders += 1;
      } else {
        itemMap.set(key, {
          key,
          nameAr: line.nameAr ?? null,
          nameEn: line.nameEn ?? null,
          quantity: line.quantity,
          revenue,
          orders: 1,
          menuItemId: line.menuItemId ?? null,
        });
      }
      for (const addon of line.addons ?? []) {
        const addonKey = (addon.nameEn || addon.nameAr || 'addon').trim().toLowerCase();
        const addonExisting = addonMap.get(addonKey);
        const addonRevenue = addon.price * line.quantity;
        if (addonExisting) {
          addonExisting.quantity += line.quantity;
          addonExisting.revenue += addonRevenue;
        } else {
          addonMap.set(addonKey, {
            key: addonKey,
            nameAr: addon.nameAr || null,
            nameEn: addon.nameEn || null,
            quantity: line.quantity,
            revenue: addonRevenue,
          });
        }
      }
    }
  }

  const items = [...itemMap.values()].sort(
    (a, b) => b.quantity - a.quantity || b.revenue - a.revenue,
  );
  const addons = [...addonMap.values()].sort(
    (a, b) => b.quantity - a.quantity || b.revenue - a.revenue,
  );

  const activeOrders = orders.length - statusCounts.cancelled;
  const peakHourOrders = Math.max(0, ...ordersByHour);
  const peakHour = peakHourOrders > 0 ? ordersByHour.indexOf(peakHourOrders) : null;

  const leastItem =
    items.length > 1
      ? [...items].sort((a, b) => a.quantity - b.quantity || a.revenue - b.revenue)[0]
      : null;

  return {
    totalOrders: orders.length,
    activeOrders,
    deliveredOrders: statusCounts.delivered,
    cancelledOrders: statusCounts.cancelled,
    inProgressOrders: activeOrders - statusCounts.delivered,
    todayOrders: ordersByDay[todayKey] ?? 0,
    yesterdayOrders: ordersByDay[yesterdayKey] ?? 0,
    totalRevenue,
    itemsRevenue,
    deliveryRevenue,
    averageOrderValue: activeOrders > 0 ? totalRevenue / activeOrders : null,
    statusCounts,
    typeCounts,
    revenueByDay,
    ordersByDay,
    ordersByHour,
    peakHour,
    peakHourOrders,
    items,
    bestItem: items[0] ?? null,
    leastItem: leastItem && items[0] && leastItem.key !== items[0].key ? leastItem : null,
    addons,
    bestAddon: addons[0] ?? null,
  };
}

export interface DailySeries {
  labels: string[];
  current: number[];
  previous: number[];
}

/** Daily revenue for the last `days` days plus the matching previous period. */
export function buildDailySeries(
  revenueByDay: Record<string, number>,
  days: number,
  now = new Date(),
): DailySeries {
  const labels: string[] = [];
  const current: number[] = [];
  const previous: number[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = shiftDay(now, -offset);
    labels.push(dayKey(day));
    current.push(revenueByDay[dayKey(day)] ?? 0);
    previous.push(revenueByDay[dayKey(shiftDay(day, -days))] ?? 0);
  }
  return { labels, current, previous };
}

export function sumLastDays(valuesByDay: Record<string, number>, days: number, now = new Date()): number {
  let sum = 0;
  for (let offset = 0; offset < days; offset += 1) {
    sum += valuesByDay[dayKey(shiftDay(now, -offset))] ?? 0;
  }
  return sum;
}

/** Percentage change of the last `days` window vs the previous window. */
export function periodDelta(valuesByDay: Record<string, number>, days: number, now = new Date()): number {
  const current = sumLastDays(valuesByDay, days, now);
  const previous = sumLastDays(valuesByDay, days, shiftDay(now, -days));
  if (previous === 0) return current > 0 ? 100 : 0;
  return ((current - previous) / previous) * 100;
}

/** Item/addon display name for a locale with graceful fallback. */
export function salesName(
  entry: { nameAr: string | null; nameEn: string | null },
  locale: 'ar' | 'en',
): string {
  return (locale === 'ar' ? entry.nameAr || entry.nameEn : entry.nameEn || entry.nameAr) || '—';
}

/** Average order value inside a day window (`periodOffset` 0 = last window). */
export function periodAverageOrderValue(
  orders: readonly Order[],
  days: number,
  now = new Date(),
  periodOffset = 0,
): number | null {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1) - periodOffset * days);
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  end.setDate(end.getDate() - periodOffset * days);
  let revenue = 0;
  let count = 0;
  for (const order of orders) {
    if (order.status === 'cancelled' || !order.createdAt) continue;
    const created = new Date(order.createdAt);
    if (created >= start && created <= end) {
      revenue += order.total;
      count += 1;
    }
  }
  return count > 0 ? revenue / count : null;
}
