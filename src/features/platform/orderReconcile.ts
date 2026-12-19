import type { Paged, PlatformOrder } from '../admin/domain/admin';
import type { OrderStatus } from '../orders/domain/orderStatus';
import { isTerminalOrderStatus, orderStatusToInt } from '../orders/domain/orderStatus';
import { diffOrderEvents, type OrderEvent, type OrderStore } from './orderStore';

/**
 * Active-order reconciliation (≈ every 30s, leader tab only).
 *
 * Paginates EVERY supported non-terminal status (pending, confirmed,
 * preparing, ready, on_the_way) with adaptive page walks — there is no
 * arbitrary "first 50 pending" detection cap. Older active orders are
 * tracked, and status changes are detected outside the first page.
 *
 * Cancellations are never inferred from a disappearance: an order that was
 * active but is missing from a COMPLETE active scan is first looked up in
 * bounded terminal scans (cancelled / delivered, newest window). Only an
 * authoritative terminal status yields a cancellation/delivery event;
 * anything that cannot be located is flagged `unresolved` and surfaced in
 * the UI instead of being silently treated as cancelled.
 */

export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'on_the_way',
] as const;

export interface ReconcileOptions {
  store: OrderStore;
  fetchPage: (params: {
    pageNumber: number;
    pageSize: number;
    status?: OrderStatus;
  }) => Promise<Paged<PlatformOrder>>;
  onEvents?: (events: OrderEvent[]) => void;
  pageSize?: number;
  /** Bound per-status walks (default 50 pages ≈ 1,000 active orders/status). */
  maxPagesPerStatus?: number;
  /** Bound terminal lookup scans (default 5 pages ≈ 100 newest). */
  maxTerminalPages?: number;
  /** Parallel status scans (default 2 — bounded concurrency). */
  concurrency?: number;
}

export interface ReconcileResult {
  /** Complete active scans per status (false ⇒ degraded, no conclusions). */
  scansComplete: boolean;
  statusCounts: Partial<Record<OrderStatus, number>>;
  events: OrderEvent[];
  /** Active orders missing from complete scans and not authoritatively resolved. */
  unresolved: string[];
  resolved: number;
  requests: number;
  warnings: string[];
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
  return results;
}

/** Fully paginates one status filter (server-side) with adaptive bounds. */
async function scanStatus(
  status: OrderStatus,
  options: ReconcileOptions,
): Promise<{ orders: PlatformOrder[]; complete: boolean; requests: number; warning: string | null }> {
  const pageSize = options.pageSize ?? 20;
  const maxPages = Math.max(1, options.maxPagesPerStatus ?? 50);
  const orders: PlatformOrder[] = [];
  const seen = new Set<string>();
  let requests = 0;
  let pageNumber = 1;
  let complete = false;

  while (pageNumber <= maxPages) {
    let page: Paged<PlatformOrder>;
    try {
      page = await options.fetchPage({ pageNumber, pageSize, status });
      requests += 1;
    } catch (error) {
      return {
        orders,
        complete: false,
        requests,
        warning: `${status} scan failed on page ${pageNumber}: ${error instanceof Error ? error.message : 'error'}`,
      };
    }
    let orderingOk = true;
    let previous: PlatformOrder | null = null;
    for (const order of page.items) {
      if (previous && previous.createdAt && order.createdAt) {
        const prevAt = Date.parse(previous.createdAt);
        const at = Date.parse(order.createdAt);
        if (Number.isFinite(prevAt) && Number.isFinite(at) && at > prevAt) {
          orderingOk = false;
        }
      }
      if (!seen.has(order.id)) {
        seen.add(order.id);
        orders.push(order);
      }
      previous = order;
    }
    if (!orderingOk) {
      return {
        orders,
        complete: false,
        requests,
        warning: `${status} scan returned out-of-order pages`,
      };
    }
    if (page.items.length < pageSize) {
      complete = true;
      break;
    }
    if (page.total !== null && orders.length >= page.total) {
      complete = true;
      break;
    }
    pageNumber += 1;
  }

  if (!complete) {
    return {
      orders,
      complete: false,
      requests,
      warning: `${status} scan hit the ${maxPages}-page bound — active orders may be under-counted`,
    };
  }
  return { orders, complete, requests, warning: null };
}

/**
 * Best-effort authoritative lookup of vanished orders inside the newest
 * terminal windows. Only an id present in a terminal list resolves the
 * order; a disappearance alone never does.
 */
async function resolveVanished(
  candidates: readonly string[],
  options: ReconcileOptions,
): Promise<{ cancelled: PlatformOrder[]; delivered: PlatformOrder[]; requests: number; complete: boolean }> {
  const pageSize = options.pageSize ?? 20;
  const maxPages = Math.max(1, options.maxTerminalPages ?? 5);
  const wanted = new Set(candidates);
  const cancelled: PlatformOrder[] = [];
  const delivered: PlatformOrder[] = [];
  let requests = 0;
  let complete = true;

  for (const status of ['cancelled', 'delivered'] as const) {
    if (wanted.size === 0) break;
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      let page: Paged<PlatformOrder>;
      try {
        page = await options.fetchPage({ pageNumber, pageSize, status });
        requests += 1;
      } catch {
        complete = false;
        break;
      }
      for (const order of page.items) {
        if (!wanted.has(order.id)) continue;
        wanted.delete(order.id);
        if (status === 'cancelled') cancelled.push(order);
        else delivered.push(order);
      }
      if (wanted.size === 0) break;
      if (page.items.length < pageSize) break; // end of that terminal list
      if (page.total !== null && pageNumber * pageSize >= page.total) break;
    }
  }

  return { cancelled, delivered, requests, complete };
}

/**
 * Runs one full reconciliation pass. Callers schedule it (runtime: ≈30s)
 * and may also run it on startup, reconnect, browser resume and
 * leader-tab changes.
 */
export async function reconcileActiveOrders(options: ReconcileOptions): Promise<ReconcileResult> {
  const store = options.store;
  const warnings: string[] = [];
  let requests = 0;

  const scans = await mapWithConcurrency(
    ACTIVE_ORDER_STATUSES,
    options.concurrency ?? 2,
    async (status) => {
      const scan = await scanStatus(status, options);
      requests += scan.requests;
      if (scan.warning) warnings.push(scan.warning);
      return { status, ...scan };
    },
  );

  const scansComplete = scans.every((scan) => scan.complete);
  const statusCounts: Partial<Record<OrderStatus, number>> = {};
  const scannedIds = new Set<string>();
  const scannedOrders: PlatformOrder[] = [];
  for (const scan of scans) {
    statusCounts[scan.status] = scan.orders.length;
    for (const order of scan.orders) {
      scannedIds.add(order.id);
      scannedOrders.push(order);
    }
  }

  // Status changes for orders the tab already knows (incl. outside page 1).
  const events = diffOrderEvents(scannedOrders, (id) => store.statusOf(id), store.knownIds());

  // Previously-active orders missing from the scans.
  const vanished: string[] = [];
  if (scansComplete) {
    for (const order of store.activeOrders()) {
      if (!scannedIds.has(order.id)) vanished.push(order.id);
    }
  }

  let resolved = 0;
  const unresolved: string[] = [];
  if (vanished.length > 0) {
    const lookup = await resolveVanished(vanished, options);
    requests += lookup.requests;
    if (!lookup.complete) {
      warnings.push('terminal lookup incomplete — vanished orders remain unresolved');
    }
    for (const order of [...lookup.cancelled, ...lookup.delivered]) {
      events.push({
        kind: order.status === 'cancelled' ? 'cancelled' : 'status',
        order,
        previousStatus: store.statusOf(order.id),
      });
      resolved += 1;
    }
    const foundIds = new Set([...lookup.cancelled, ...lookup.delivered].map((order) => order.id));
    for (const id of vanished) {
      if (!foundIds.has(id)) unresolved.push(id);
    }
    if (unresolved.length > 0) {
      warnings.push(
        `${unresolved.length} active order(s) could not be located in terminal scans — verify manually`,
      );
    }
  }

  if (scansComplete) {
    // Applying terminal events clears their unresolved flags; still-missing
    // orders are then flagged for manual review.
    store.applyEvents(events);
    if (unresolved.length > 0) store.markUnresolved(unresolved);
  } else {
    // Incomplete scans still apply what they saw, but no conclusions about
    // missing orders are drawn and no checkpoint-style state is dropped.
    store.upsert(scannedOrders);
  }

  if (scansComplete && warnings.length === 0) {
    store.setDegraded(null);
  } else if (warnings.length > 0) {
    store.setDegraded(`active-order reconciliation degraded: ${warnings[0]}`);
  }

  store.markSynced();
  if (events.length > 0) options.onEvents?.(events);

  return { scansComplete, statusCounts, events, unresolved, resolved, requests, warnings };
}

/** Statuses the reconciler treats as non-terminal (exported for tests). */
export function isReconciledStatus(status: OrderStatus): boolean {
  return !isTerminalOrderStatus(status) && ACTIVE_ORDER_STATUSES.includes(status);
}

/** Exposed so tests can assert the integer mapping used in queries. */
export const reconcileStatusQueryValue = orderStatusToInt;
