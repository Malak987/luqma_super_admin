import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderWatcher } from '../features/platform/orderWatcher';
import { OrderStore } from '../features/platform/orderStore';
import { ApiError } from '../lib/api/errors';
import type { Paged, PlatformOrder } from '../features/admin/domain/admin';

/**
 * Platform order watcher: 5s cadence (≈12 polls/min), no overlap, backoff
 * with jitter, 429 Retry-After, disconnection handling, auth pause, stop on
 * logout, burst absorption (20–1000+), incomplete-sync degradation.
 */

function makeOrder(id: string, createdAt: string): PlatformOrder {
  return {
    id,
    customerId: `c-${id}`,
    customerName: 'Test',
    storeId: 's1',
    storeNameAr: 'Store',
    storeNameEn: 'Store',
    customerPhone: null,
    status: 'pending',
    orderType: 'dine_in',
    total: 10,
    subtotal: 10,
    deliveryFee: null,
    serviceFee: null,
    discount: null,
    commissionAmount: null,
    itemsCount: 0,
    lines: [],
    tableName: null,
    driverName: null,
    notes: null,
    createdAt,
    deliveryDriverId: null,
  };
}

function seedRows(count: number, prefix = 'old'): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (let i = 0; i < count; i += 1) {
    const offset = count - 1 - i;
    rows.push([
      `${prefix}-${String(count - i).padStart(4, '0')}`,
      `2026-12-19T09:${String(Math.floor(offset / 60)).padStart(2, '0')}:${String(offset % 60).padStart(2, '0')}.000Z`,
    ]);
  }
  return rows;
}

function burstRows(count: number): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (let i = 0; i < count; i += 1) {
    const offset = count - 1 - i;
    rows.push([
      `new-${String(count - i).padStart(4, '0')}`,
      `2026-12-19T10:${String(Math.floor(offset / 60)).padStart(2, '0')}:${String(offset % 60).padStart(2, '0')}.000Z`,
    ]);
  }
  return rows;
}

interface FakeServer {
  rows: PlatformOrder[];
  fetchPage: (params: { pageNumber: number; pageSize: number; status?: unknown }) => Promise<Paged<PlatformOrder>>;
}

function makeServer(pairs: Array<[string, string]>): FakeServer {
  const rows = pairs.map(([id, ts]) => makeOrder(id, ts));
  return {
    rows,
    async fetchPage({ pageNumber, pageSize }) {
      const start = (pageNumber - 1) * pageSize;
      return { items: rows.slice(start, start + pageSize), total: rows.length };
    },
  };
}

function seedStore(store: OrderStore, pairs: Array<[string, string]>): void {
  store.applyEvents(pairs.map(([id, ts]) => ({ kind: 'new' as const, order: makeOrder(id, ts) })));
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('OrderWatcher — cadence & request budget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls ≈12 times per minute in steady state (one page request each)', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const server = makeServer([...seedRows(20)]);
    let requests = 0;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0.5,
      fetchPage: async (params) => {
        requests += 1;
        return server.fetchPage(params);
      },
    });
    watcher.start();
    await flush();
    expect(watcher.stats().polls).toBe(1);
    expect(requests).toBe(1);

    await vi.advanceTimersByTimeAsync(55_000); // cycles at +5s..+55s
    const stats = watcher.stats();
    expect(stats.polls).toBe(12); // t0 + 11 cycles
    expect(requests).toBe(12); // exactly one page per healthy cycle
    expect(stats.phase).toBe('running');
    expect(stats.lastComplete).toBe(true);
    watcher.stop();
  });

  it('never overlaps cycles even when a fetch hangs', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const releaser: { fn: (() => void) | null } = { fn: null };
    let requests = 0;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: () => {
        requests += 1;
        return new Promise<Paged<PlatformOrder>>((resolve) => {
          releaser.fn = () => resolve({ items: [], total: 0 });
        });
      },
    });
    watcher.start();
    await flush();
    expect(requests).toBe(1);
    // 10 cadence windows pass while the fetch hangs → no second request.
    await vi.advanceTimersByTimeAsync(50_000);
    expect(requests).toBe(1);
    expect(watcher.stats().nextPollAt).toBeNull(); // chained scheduling only after completion
    releaser.fn?.();
    await flush();
    expect(watcher.stats().polls).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requests).toBe(2); // cadence resumes
    watcher.stop();
  });

  it('reconcileIfStale skips fresh polls and runs stale ones', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const server = makeServer([...seedRows(20)]);
    let requests = 0;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 60_000,
      random: () => 0,
      fetchPage: async (params) => {
        requests += 1;
        return server.fetchPage(params);
      },
    });
    watcher.start();
    await flush();
    expect(requests).toBe(1);

    await watcher.reconcileIfStale(5_000); // age 0 → skipped
    expect(requests).toBe(1);

    await vi.advanceTimersByTimeAsync(10_000); // no scheduled cycle yet (60s cadence)
    await watcher.reconcileIfStale(5_000); // age 10s → runs
    expect(requests).toBe(2);
    watcher.stop();
  });
});

describe('OrderWatcher — failures, backoff, 429, auth', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('backs off exponentially with jitter on network failures', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    let fail = true;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      maxBackoffMs: 60_000,
      random: () => 1, // maximum jitter within the spread
      fetchPage: async () => {
        if (fail) throw new ApiError('network', 'offline');
        return { items: [], total: 0 };
      },
    });
    watcher.start();
    await flush();
    expect(watcher.stats().phase).toBe('backoff');
    const delay1 = watcher.stats().nextPollAt! - Date.now();
    expect(delay1).toBeGreaterThanOrEqual(5_000); // 5s base + jitter

    await vi.advanceTimersByTimeAsync(delay1);
    await flush();
    const delay2 = watcher.stats().nextPollAt! - Date.now();
    expect(delay2).toBeGreaterThanOrEqual(10_000); // doubled
    expect(watcher.stats().consecutiveFailures).toBe(2);

    await vi.advanceTimersByTimeAsync(delay2);
    await flush();
    const delay3 = watcher.stats().nextPollAt! - Date.now();
    expect(delay3).toBeGreaterThanOrEqual(20_000); // doubled again
    expect(store.getSnapshot().degraded?.reason).toMatch(/order polling failed/);

    // Recovery clears the degraded flag and resumes healthy cadence.
    fail = false;
    await vi.advanceTimersByTimeAsync(delay3);
    await flush();
    expect(watcher.stats().phase).toBe('running');
    expect(store.getSnapshot().degraded).toBeNull();
    watcher.stop();
  });

  it('honors Retry-After on HTTP 429', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const shouldFail = true;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: async () => {
        if (shouldFail) throw new ApiError('http', 'slow down', 429, 30_000);
        return { items: [], total: 0 };
      },
    });
    watcher.start();
    await flush();
    expect(watcher.stats().phase).toBe('backoff');
    const delay = watcher.stats().nextPollAt! - Date.now();
    expect(delay).toBeGreaterThanOrEqual(30_000); // never polls before Retry-After
    watcher.stop();
  });

  it('pauses without hammering when authorization is lost', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    let requests = 0;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: async () => {
        requests += 1;
        throw new ApiError('unauthorized', 'expired', 401);
      },
    });
    watcher.start();
    await flush();
    expect(watcher.stats().phase).toBe('paused-auth');
    expect(watcher.stats().nextPollAt).toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(requests).toBe(1); // exactly one probe, then silence
    watcher.stop();
  });

  it('stop() ends polling and discards in-flight responses (logout)', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const server = makeServer([...seedRows(20), ...burstRows(5)]);
    const releaser: { fn: ((page: Paged<PlatformOrder>) => void) | null } = { fn: null };
    let requests = 0;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: (params) => {
        requests += 1;
        void params;
        return new Promise<Paged<PlatformOrder>>((resolve) => {
          releaser.fn = resolve;
        });
      },
    });
    watcher.start();
    await flush();
    const sizeBefore = store.knownIds().size;
    watcher.stop();
    // The response arrives after logout → discarded, store untouched.
    releaser.fn?.(await server.fetchPage({ pageNumber: 1, pageSize: 20 }));
    await flush();
    expect(store.knownIds().size).toBe(sizeBefore);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests).toBe(1); // nothing scheduled after stop
    expect(watcher.stats().phase).toBe('stopped');
  });
});

describe('OrderWatcher — bursts & degradation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('absorbs a 600-order burst in a single cycle with zero misses', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const server = makeServer([...burstRows(600), ...seedRows(20)]);
    let requests = 0;
    const newEvents: string[] = [];
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: async (params) => {
        requests += 1;
        return server.fetchPage(params);
      },
      onEvents: (events) => {
        for (const event of events) if (event.kind === 'new') newEvents.push(event.order.id);
      },
    });
    watcher.start();
    await flush();

    expect(store.knownIds().size).toBe(620);
    expect(newEvents.length).toBe(600);
    expect(watcher.stats().lastComplete).toBe(true);
    expect(store.getSnapshot().degraded).toBeNull();
    // Bounded adaptive walk: baseline page + walk + recheck — not history.
    expect(requests).toBeLessThanOrEqual(40);
    expect(requests).toBeGreaterThanOrEqual(31);
    watcher.stop();
  });

  it('1000-order burst is fully absorbed', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const server = makeServer([...burstRows(1000), ...seedRows(20)]);
    let requests = 0;
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: async (params) => {
        requests += 1;
        return server.fetchPage(params);
      },
    });
    watcher.start();
    await flush();
    expect(store.knownIds().size).toBe(1020);
    expect(watcher.stats().lastComplete).toBe(true);
    expect(requests).toBeLessThanOrEqual(55);
    watcher.stop();
  });

  it('incomplete sync degrades visibly instead of silently dropping orders', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    // Endless pages that never overlap the known set (pathological server).
    const endless = async ({ pageNumber, pageSize }: { pageNumber: number; pageSize: number }) => ({
      items: Array.from({ length: pageSize }, (_, i) =>
        makeOrder(`x-${pageNumber}-${i}`, '2026-12-19T10:00:00.000Z'),
      ),
      total: 1_000_000,
    });
    const cycles: Array<{ ok: boolean; complete: boolean }> = [];
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      maxPagesPerSync: 3,
      fetchPage: endless,
      onCycle: (info) => cycles.push({ ok: info.ok, complete: info.complete }),
    });
    watcher.start();
    await flush();
    expect(cycles[0]).toEqual({ ok: true, complete: false });
    expect(store.getSnapshot().degraded?.reason).toMatch(/incomplete/);
    expect(watcher.stats().lastComplete).toBe(false);
    watcher.stop();
  });

  it('reports cycles through onCycle for sync alerts', async () => {
    const store = new OrderStore();
    seedStore(store, seedRows(20));
    const server = makeServer([...seedRows(20)]);
    const cycles: Array<{ ok: boolean; failures: number }> = [];
    const watcher = new OrderWatcher({
      store,
      intervalMs: 5_000,
      random: () => 0,
      fetchPage: (params) => server.fetchPage(params),
      onCycle: (info) => cycles.push({ ok: info.ok, failures: info.failures }),
    });
    watcher.start();
    await flush();
    expect(cycles).toEqual([{ ok: true, failures: 0 }]);
    watcher.stop();
  });
});
