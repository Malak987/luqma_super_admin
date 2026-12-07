import type { Order } from '../../orders/domain/order';
import { ORDER_STATUSES, type OrderStatus, type OrderType } from '../../orders/domain/orderStatus';

/** Owner-facing commission summary for one restaurant (GET /Commission/GetMySummary). */
export interface CommissionSummary {
  storeId: string;
  storeNameAr: string | null;
  storeNameEn: string | null;
  /** Commission Luqma still has to collect for this restaurant. */
  pendingCommission: number;
  /** How many (non-cancelled) orders the pending commission comes from. */
  pendingOrdersCount: number;
  /** ISO timestamp of the last collection, or null when never collected. */
  lastCollectedAt: string | null;
}

export interface CommissionStats {
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  inProgressOrders: number;
  /** Orders that arrived remotely through the customer app: delivery + pickup. */
  appOrders: number;
  dineInOrders: number;
  deliveryOrders: number;
  pickupOrders: number;
  byStatus: Record<OrderStatus, number>;
  byType: Record<OrderType, number>;
  /** Sum of item values (subtotal) of non-cancelled orders — the commission base. */
  itemsSubtotal: number;
  /** Delivery fees of non-cancelled orders — never part of the commission base. */
  deliveryFees: number;
  /** Total sales (items + delivery fees) of non-cancelled orders. */
  totalSales: number;
  /** Commission snapshot rate (%), taken from the orders / derived from totals. */
  commissionRate: number | null;
  /** Commission of cancelled orders — excluded from what Luqma collects. */
  cancelledCommission: number;
  /** Commission Luqma already collected in the past. */
  collectedCommission: number;
  /** Amount Luqma still has to collect (official summary wins over math). */
  pendingCommission: number;
  pendingOrdersCount: number;
  averageCommissionPerPendingOrder: number | null;
  lastCollectedAt: string | null;
  /** Delivered share of non-cancelled orders (0–100), null when undefined. */
  completionRate: number | null;
  /** Cancelled share of all orders (0–100), null when there are no orders. */
  cancellationRate: number | null;
}

function orderCommission(order: Order): number {
  if (typeof order.commissionAmount === 'number' && Number.isFinite(order.commissionAmount)) {
    return order.commissionAmount;
  }
  const rate = order.commissionRate;
  const base = order.subtotal ?? order.total;
  if (typeof rate === 'number' && Number.isFinite(rate) && Number.isFinite(base)) {
    return (base * rate) / 100;
  }
  return 0;
}

function orderSubtotal(order: Order): number {
  if (typeof order.subtotal === 'number' && Number.isFinite(order.subtotal)) {
    return order.subtotal;
  }
  return order.total;
}

/**
 * Builds every number on the "Luqma collection" page from the restaurant's
 * own orders plus the official `GetMySummary` payload. The summary is the
 * source of truth for the amount still to collect; cancelled orders never
 * contribute to it (verified live: their commission is excluded).
 */
export function calculateCommissionStats(
  orders: readonly Order[],
  summary?: CommissionSummary | null,
): CommissionStats {
  const byStatus = Object.fromEntries(ORDER_STATUSES.map((status) => [status, 0])) as Record<
    OrderStatus,
    number
  >;
  const byType: Record<OrderType, number> = { delivery: 0, pickup: 0, dine_in: 0 };

  let itemsSubtotal = 0;
  let deliveryFees = 0;
  let totalSales = 0;
  let cancelledCommission = 0;
  let collectedCommission = 0;
  let pendingFromOrders = 0;
  let pendingCountFromOrders = 0;
  const rates: number[] = [];

  for (const order of orders) {
    byStatus[order.status] += 1;
    byType[order.orderType] += 1;
    if (typeof order.commissionRate === 'number' && Number.isFinite(order.commissionRate)) {
      rates.push(order.commissionRate);
    }
    const commission = orderCommission(order);
    if (order.status === 'cancelled') {
      cancelledCommission += commission;
      continue;
    }
    itemsSubtotal += orderSubtotal(order);
    deliveryFees += order.deliveryFee ?? 0;
    totalSales += order.total;
    if (order.isCommissionCollected === true) {
      collectedCommission += commission;
    } else {
      pendingFromOrders += commission;
      pendingCountFromOrders += 1;
    }
  }

  const totalOrders = orders.length;
  const deliveredOrders = byStatus.delivered;
  const cancelledOrders = byStatus.cancelled;
  const nonCancelled = totalOrders - cancelledOrders;

  const derivedRate =
    itemsSubtotal > 0 ? ((pendingFromOrders + collectedCommission) / itemsSubtotal) * 100 : null;
  const commissionRate =
    rates.length > 0
      ? rates.sort((a, b) => a - b)[Math.floor(rates.length / 2)]
      : derivedRate !== null && Number.isFinite(derivedRate)
        ? Math.round(derivedRate * 100) / 100
        : null;

  const pendingCommission = summary ? summary.pendingCommission : pendingFromOrders;
  const pendingOrdersCount = summary ? summary.pendingOrdersCount : pendingCountFromOrders;

  return {
    totalOrders,
    deliveredOrders,
    cancelledOrders,
    inProgressOrders: nonCancelled - deliveredOrders,
    appOrders: byType.delivery + byType.pickup,
    dineInOrders: byType.dine_in,
    deliveryOrders: byType.delivery,
    pickupOrders: byType.pickup,
    byStatus,
    byType,
    itemsSubtotal,
    deliveryFees,
    totalSales,
    commissionRate,
    cancelledCommission,
    collectedCommission,
    pendingCommission,
    pendingOrdersCount,
    averageCommissionPerPendingOrder:
      pendingOrdersCount > 0 ? pendingCommission / pendingOrdersCount : null,
    lastCollectedAt: summary?.lastCollectedAt ?? null,
    completionRate: nonCancelled > 0 ? (deliveredOrders / nonCancelled) * 100 : null,
    cancellationRate: totalOrders > 0 ? (cancelledOrders / totalOrders) * 100 : null,
  };
}
