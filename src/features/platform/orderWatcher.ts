import { isApiError } from '../../lib/api/errors';
import type { Paged, PlatformOrder } from '../admin/domain/admin';
import type { OrderStatus } from '../orders/domain/orderStatus';
import { syncRecentOrders } from './orderSync';
import { diffOrderEvents, type OrderEvent, type OrderStore } from './orderStore';

/**
 * Platform-wide global order watcher.
 *
 * One centralized loop (leader tab only) monitors orders across ALL
 * restaurants through the existing platform endpoint
 * `GET /api/Order/GetAll` (no storeId) with the smallest reliable query:
 * page 1 of 20 orders. Adaptive pagination (orderSync) fills gaps only
 * when the first page no longer overlaps the checkpoint, so bursts larger
 * than the page size are never missed while idle operation costs exactly
 * one request per cycle.
 *
 * - ~12 polling cycles per minute under healthy conditions (5s cadence).
 * - No overlapping cycles (chained scheduling + in-flight guard).
 * - Exponential backoff with jitter on failures; HTTP 429 honors
 *   Retry-After.
 * - Immediate reconcile after connectivity recovery, browser resume and
 *   leader acquisition (external triggers call `reconcileNow`).
 * - Stops on logout / authorization loss (`stop()` from the runtime and an
 *   unauthorized-aware pause inside the loop).
 * - Late responses from a previous generation are discarded.
 */

export type WatcherPhase = 'idle' | 'running' | 'backoff' | 'paused-auth' | 'stopped';

export interface OrderWatcherStats {
  phase: WatcherPhase;
  polls: number;
  /** Network requests issued by the watcher (page fetches). */
  requests: number;
  lastPollAt: number | null;
  nextPollAt: number | null;
  consecutiveFailures: number;
  lastComplete: boolean;
  lastWarnings: string[];
  lastDurationMs: number | null;
}

export interface OrderWatcherOptions {
  store: OrderStore;
  fetchPage: (params: {
    pageNumber: number;
    pageSize: number;
    status?: OrderStatus;
  }) => Promise<Paged<PlatformOrder>>;
  onEvents?: (events: OrderEvent[]) => void;
  /** Called after every cycle (success or failure) — used for sync alerts. */
  onCycle?: (info: { ok: boolean; failures: number; complete: boolean }) => void;
  /** Healthy cadence (spec: 5 seconds). */
  intervalMs?: number;
  maxBackoffMs?: number;
  pageSize?: number;
  maxPagesPerSync?: number;
  /** Injectable timers for deterministic tests. */
  schedule?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  unschedule?: (handle: ReturnType<typeof setTimeout>) => void;
  random?: () => number;
  now?: () => number;
}

export class OrderWatcher {
  private readonly options: Required<
    Pick<OrderWatcherOptions, 'intervalMs' | 'maxBackoffMs' | 'pageSize' | 'maxPagesPerSync'>
  > &
    OrderWatcherOptions;

  private phase: WatcherPhase = 'stopped';
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private consecutiveFailures = 0;
  private checkpoint = new Set<string>();
  private polls = 0;
  private requests = 0;
  private lastPollAt: number | null = null;
  private nextPollAt: number | null = null;
  private lastComplete = true;
  private lastWarnings: string[] = [];
  private lastDurationMs: number | null = null;

  constructor(options: OrderWatcherOptions) {
    this.options = {
      intervalMs: 5_000,
      maxBackoffMs: 60_000,
      pageSize: 20,
      maxPagesPerSync: 120,
      ...options,
    };
  }

  start(): void {
    if (this.phase === 'running' || this.phase === 'backoff') return;
    this.generation += 1;
    this.consecutiveFailures = 0;
    this.phase = 'running';
    // Seed the checkpoint from whatever the tab already knows (shared store
    // from a previous leader or page loads) so the first cycle after a
    // leader change does not re-baseline blindly.
    if (this.checkpoint.size === 0) {
      this.checkpoint = this.options.store.knownIds();
    }
    void this.runCycle();
  }

  stop(): void {
    this.generation += 1;
    this.phase = 'stopped';
    this.clearTimer();
    this.nextPollAt = null;
    this.inFlight = false;
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    if (this.options.unschedule) this.options.unschedule(this.timer);
    else clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * Reconcile only when the last poll is older than `minAgeMs` — used on
   * tab-focus so rapid visibility flips can never trigger request storms.
   */
  reconcileIfStale(minAgeMs: number): Promise<void> {
    if (this.phase === 'stopped') return Promise.resolve();
    if (this.lastPollAt !== null && this.now() - this.lastPollAt < minAgeMs) {
      return Promise.resolve();
    }
    return this.reconcileNow();
  }

  /** Immediate cycle: reconnect, resume, leader change, manual refresh. */
  reconcileNow(): Promise<void> {
    if (this.phase === 'stopped') return Promise.resolve();
    if (this.inFlight) return Promise.resolve();
    this.clearTimer();
    this.nextPollAt = null;
    return this.runCycle();
  }

  stats(): OrderWatcherStats {
    return {
      phase: this.phase,
      polls: this.polls,
      requests: this.requests,
      lastPollAt: this.lastPollAt,
      nextPollAt: this.nextPollAt,
      consecutiveFailures: this.consecutiveFailures,
      lastComplete: this.lastComplete,
      lastWarnings: [...this.lastWarnings],
      lastDurationMs: this.lastDurationMs,
    };
  }

  private scheduleNext(delayMs: number): void {
    const generation = this.generation;
    this.nextPollAt = this.now() + delayMs;
    this.timer = (this.options.schedule ?? setTimeout)(() => {
      this.timer = null;
      if (generation !== this.generation || this.phase === 'stopped') return;
      void this.runCycle();
    }, delayMs);
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  private async runCycle(): Promise<void> {
    if (this.inFlight || this.phase === 'stopped') return;
    const generation = this.generation;
    this.inFlight = true;
    const startedAt = this.now();
    // orderSync folds fetch failures into warnings — remember the underlying
    // error so backoff / Retry-After / auth-pause stay reachable.
    let fetchError: unknown = null;

    try {
      const store = this.options.store;
      const baseline = this.checkpoint.size === 0;
      const result = await syncRecentOrders({
        knownIds: this.checkpoint,
        baseline,
        pageSize: this.options.pageSize,
        maxPages: this.options.maxPagesPerSync,
        fetchPage: async (pageNumber, pageSize) => {
          this.requests += 1;
          try {
            const page = await this.options.fetchPage({ pageNumber, pageSize });
            return { orders: page.items, totalCount: page.total };
          } catch (error) {
            fetchError ??= error;
            throw error;
          }
        },
      });

      if (generation !== this.generation) return; // superseded (logout/stop)

      const events = diffOrderEvents(
        result.orders,
        (id) => store.statusOf(id),
        this.checkpoint,
      );
      store.applyEvents(events);
      this.lastComplete = result.complete;
      this.lastWarnings = result.warnings.map((warning) => `${warning.kind}:${warning.detail}`);

      if (result.complete) {
        // Checkpoint advances ONLY after a complete synchronization.
        for (const order of result.orders) this.checkpoint.add(order.id);
        // Keep the checkpoint bounded to the known window.
        if (this.checkpoint.size > 5_000) {
          const recent = new Set(store.knownIds());
          this.checkpoint = new Set([...this.checkpoint].filter((id) => recent.has(id)));
        }
        store.setDegraded(null);
        this.consecutiveFailures = 0;
        this.phase = 'running';
      } else {
        store.setDegraded(
          `order sync incomplete (${this.lastWarnings.join('; ') || 'unknown'}) — new orders may be missing`,
        );
      }

      store.markSynced(this.now());
      this.polls += 1;
      this.lastPollAt = this.now();
      this.lastDurationMs = this.now() - startedAt;
      if (events.length > 0) this.options.onEvents?.(events);

      if (fetchError !== null && !result.complete) {
        // Network / HTTP failure inside the sync: back off instead of
        // hammering (429 honors Retry-After; 401 pauses the loop).
        this.handleFetchFailure(fetchError);
        return;
      }

      this.options.onCycle?.({ ok: true, failures: 0, complete: result.complete });
      if (generation === this.generation) this.scheduleNext(this.options.intervalMs);
    } catch (error) {
      if (generation !== this.generation) return;
      this.lastPollAt = this.now();
      this.lastDurationMs = this.now() - startedAt;
      this.handleFetchFailure(error);
    } finally {
      this.inFlight = false;
    }
  }

  /** Shared failure path: auth pause, degraded banner, backoff + jitter. */
  private handleFetchFailure(error: unknown): void {
    this.consecutiveFailures += 1;

    if (isApiError(error) && error.kind === 'unauthorized') {
      // Authorization lost: pause immediately — the runtime stops the
      // watcher on session expiry; never hammer an unauthorized API.
      this.phase = 'paused-auth';
      this.options.onCycle?.({ ok: false, failures: this.consecutiveFailures, complete: false });
      return;
    }

    this.phase = 'backoff';
    this.options.store.setDegraded(
      `order polling failed (${isApiError(error) ? error.kind : 'error'}) — retrying with backoff`,
    );
    this.options.onCycle?.({
      ok: false,
      failures: this.consecutiveFailures,
      complete: false,
    });
    if (this.generation === this.generation) this.scheduleNext(this.backoffDelay(error));
  }

  private backoffDelay(error: unknown): number {
    const base = this.options.intervalMs;
    const exponential = Math.min(base * 2 ** (this.consecutiveFailures - 1), this.options.maxBackoffMs);
    const jitterSpread = Math.min(exponential * 0.2, 2_000);
    const jitter = (this.options.random ?? Math.random)() * jitterSpread;
    let delay = exponential + jitter;
    if (isApiError(error) && error.status === 429 && error.retryAfterMs !== undefined) {
      delay = Math.max(delay, error.retryAfterMs);
    }
    return Math.round(delay);
  }
}
