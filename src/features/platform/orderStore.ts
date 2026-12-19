import type { PlatformOrder } from '../admin/domain/admin';
import type { OrderStatus } from '../orders/domain/orderStatus';
import { isTerminalOrderStatus } from '../orders/domain/orderStatus';

/**
 * Platform-wide shared order state. One instance per browser tab, fed by
 * the centralized order watcher, active-order reconciliation, cross-tab
 * deltas and page mutations. Every dashboard view (overview, orders rail,
 * overdue banner, notifications) reads this single store instead of
 * issuing its own polling requests.
 */

export type OrderEventKind = 'new' | 'status' | 'cancelled' | 'resolved' | 'unresolved';

export interface OrderEvent {
  kind: OrderEventKind;
  order: PlatformOrder;
  previousStatus?: OrderStatus;
}

export interface OrderStoreState {
  /** Newest-first, capped. */
  orders: PlatformOrder[];
  /** Id → status for every known order (bounded). */
  statuses: Map<string, OrderStatus>;
  /**
   * Active orders that disappeared from a COMPLETE active-status scan but
   * could not be authoritatively resolved (no Order/GetById exists). Never
   * treated as cancelled — surfaced for manual review instead.
   */
  unresolved: Set<string>;
  /** Human-readable reason when sync reliability is degraded. */
  degraded: { reason: string; at: number } | null;
  lastSyncAt: number | null;
  /** Bumped on every change — subscribers diff on `version`. */
  version: number;
}

const MAX_ORDERS = 2_000;
const MAX_STATUSES = 5_000;

type Listener = (state: OrderStoreState) => void;

function sortNewestFirst(orders: PlatformOrder[]): PlatformOrder[] {
  return [...orders].sort((a, b) => {
    const aAt = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
    const bAt = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
    if (Number.isFinite(aAt) && Number.isFinite(bAt) && aAt !== bAt) return bAt - aAt;
    return 0; // stable for equal/unknown timestamps
  });
}

export class OrderStore {
  private orderById = new Map<string, PlatformOrder>();
  private statuses = new Map<string, OrderStatus>();
  private unresolved = new Set<string>();
  private degraded: { reason: string; at: number } | null = null;
  private lastSyncAt: number | null = null;
  private version = 0;
  private orders: PlatformOrder[] = [];
  private snapshot: OrderStoreState;
  private listeners = new Set<Listener>();

  constructor() {
    this.snapshot = this.buildSnapshot();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): OrderStoreState {
    return this.snapshot;
  }

  /** Applies watcher/reconcile events. Idempotent and dedup-aware. */
  applyEvents(events: readonly OrderEvent[]): { applied: number } {
    if (events.length === 0) return { applied: 0 };
    let changed = false;
    for (const event of events) {
      const { order } = event;
      const exists = this.orderById.has(order.id);
      if (event.kind === 'new' && exists) continue;
      this.orderById.set(order.id, order);
      this.statuses.set(order.id, order.status);
      if (event.kind === 'unresolved') {
        this.unresolved.add(order.id);
      } else {
        this.unresolved.delete(order.id);
      }
      changed = true;
    }
    if (changed) this.commit();
    return { applied: changed ? events.length : 0 };
  }

  /** Bulk upsert used by reconciliation scans (no event fan-out). */
  upsert(orders: readonly PlatformOrder[]): void {
    let changed = false;
    for (const order of orders) {
      if (!this.orderById.has(order.id)) changed = true;
      this.orderById.set(order.id, order);
      this.statuses.set(order.id, order.status);
    }
    if (changed) this.commit();
  }

  has(id: string): boolean {
    return this.orderById.has(id);
  }

  get(id: string): PlatformOrder | undefined {
    return this.orderById.get(id);
  }

  markUnresolved(ids: Iterable<string>): void {
    let changed = false;
    for (const id of ids) {
      if (!this.unresolved.has(id)) {
        this.unresolved.add(id);
        changed = true;
      }
    }
    if (changed) this.commit();
  }

  resolve(ids: Iterable<string>): void {
    let changed = false;
    for (const id of ids) {
      if (this.unresolved.delete(id)) changed = true;
    }
    if (changed) this.commit();
  }

  setDegraded(reason: string | null): void {
    if (reason === null) {
      if (this.degraded === null) return;
      this.degraded = null;
      this.commit();
      return;
    }
    if (this.degraded?.reason === reason) return;
    this.degraded = { reason, at: Date.now() };
    this.commit();
  }

  markSynced(at: number = Date.now()): void {
    this.lastSyncAt = at;
    this.commit();
  }

  statusOf(id: string): OrderStatus | undefined {
    return this.statuses.get(id);
  }

  knownIds(): Set<string> {
    return new Set(this.statuses.keys());
  }

  activeOrders(): PlatformOrder[] {
    return this.orders.filter((order) => !isTerminalOrderStatus(order.status));
  }

  reset(): void {
    this.orderById = new Map();
    this.statuses = new Map();
    this.unresolved = new Set();
    this.degraded = null;
    this.lastSyncAt = null;
    this.commit();
  }

  /**
   * Cross-tab hydration: a follower tab replaces its view with the
   * leader's snapshot (same session only — the runtime verifies the
   * session fingerprint before applying).
   */
  hydrate(payload: {
    orders: PlatformOrder[];
    unresolved?: Iterable<string>;
    degraded?: { reason: string; at: number } | null;
    lastSyncAt?: number | null;
  }): void {
    this.orderById = new Map(payload.orders.map((order) => [order.id, order]));
    this.statuses = new Map(payload.orders.map((order) => [order.id, order.status]));
    this.unresolved = new Set(payload.unresolved ?? []);
    this.degraded = payload.degraded ?? null;
    this.lastSyncAt = payload.lastSyncAt ?? null;
    this.commit();
  }

  private commit(): void {
    // Bounded memory: keep the newest window of orders and statuses.
    if (this.orderById.size > MAX_ORDERS) {
      const sortedAll = sortNewestFirst([...this.orderById.values()]);
      const keep = sortedAll.slice(0, MAX_ORDERS);
      this.orderById = new Map(keep.map((order) => [order.id, order]));
      this.orders = keep;
      for (const id of [...this.statuses.keys()]) {
        if (!this.orderById.has(id)) this.statuses.delete(id);
      }
    } else {
      this.orders = sortNewestFirst([...this.orderById.values()]);
    }
    if (this.statuses.size > MAX_STATUSES) {
      const keep = new Set(this.orderById.keys());
      for (const id of [...this.statuses.keys()]) {
        if (!keep.has(id)) this.statuses.delete(id);
      }
    }
    this.version += 1;
    this.snapshot = this.buildSnapshot();
    for (const listener of [...this.listeners]) {
      try {
        listener(this.snapshot);
      } catch {
        /* a broken subscriber must not break the store */
      }
    }
  }

  private buildSnapshot(): OrderStoreState {
    return {
      orders: this.orders,
      statuses: this.statuses,
      unresolved: this.unresolved,
      degraded: this.degraded,
      lastSyncAt: this.lastSyncAt,
      version: this.version,
    };
  }
}

/** The tab's shared platform order store. */
export const platformOrderStore = new OrderStore();

/**
 * Computes the events produced by one sync result against the current
 * status map: brand-new orders, status transitions (incl. cancellations
 * detected outside the first page) and nothing else. Disappearance from a
 * paginated response never yields a cancellation — only an authoritative
 * status value does.
 */
export function diffOrderEvents(
  incoming: readonly PlatformOrder[],
  statusOf: (id: string) => OrderStatus | undefined,
  knownIds: ReadonlySet<string>,
): OrderEvent[] {
  const events: OrderEvent[] = [];
  for (const order of incoming) {
    const previous = statusOf(order.id);
    if (previous === undefined) {
      if (!knownIds.has(order.id)) {
        events.push({ kind: 'new', order });
      } else {
        events.push({ kind: 'status', order });
      }
      continue;
    }
    if (previous !== order.status) {
      events.push({
        kind: order.status === 'cancelled' ? 'cancelled' : 'status',
        order,
        previousStatus: previous,
      });
    }
  }
  return events;
}
