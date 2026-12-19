import { describe, expect, it } from 'vitest';
import { findOrderingViolation, syncRecentOrders, type SyncFetchPage } from '../features/platform/orderSync';
import type { PlatformOrder } from '../features/admin/domain/admin';

/**
 * Adaptive order pagination: burst-safe (20–1000+), checkpoint discipline
 * (`complete` only on boundary/end-of-data with zero warnings), dedup by id,
 * ordering validation, bounded walks (no full-history downloads).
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

/** Newest-first server list (createdAt desc, id tiebreak desc). */
function makeServer(orderIds: Array<[string, string]>) {
  const rows = orderIds.map(([id, ts]) => makeOrder(id, ts));
  const server = {
    rows,
    /** Simulates a brand-new order arriving during the walk (lands on top). */
    insertOnTop: [] as PlatformOrder[],
    fetchPage: async (pageNumber: number, pageSize: number): Promise<{ orders: PlatformOrder[]; totalCount: number | null }> => {
      if (pageNumber === 2 && server.insertOnTop.length > 0) {
        server.rows.unshift(...server.insertOnTop);
        server.insertOnTop = [];
      }
      const start = (pageNumber - 1) * pageSize;
      return { orders: server.rows.slice(start, start + pageSize), totalCount: server.rows.length };
    },
  };
  return server;
}

/** 20 known ids (settled state after a baseline sync), newest first. */
function seedKnown(count = 20): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (let i = 0; i < count; i += 1) {
    rows.push([
      `old-${String(count - i).padStart(4, '0')}`,
      `2026-12-19T09:${String(59 - Math.floor(i / 60)).padStart(2, '0')}:${String(59 - (i % 60)).padStart(2, '0')}.000Z`,
    ]);
  }
  return rows;
}

/** Newest-first burst: first row is the newest order (largest id, latest ts). */
function burst(count: number): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  for (let i = 0; i < count; i += 1) {
    const offset = count - 1 - i; // seconds since 10:00:00, descending
    const m = String(Math.floor(offset / 60)).padStart(2, '0');
    const s = String(offset % 60).padStart(2, '0');
    rows.push([`new-${String(count - i).padStart(4, '0')}`, `2026-12-19T10:${m}:${s}.000Z`]);
  }
  return rows;
}

function knownSet(): Set<string> {
  return new Set(seedKnown(20).map(([id]) => id));
}


describe('findOrderingViolation', () => {
  it('accepts equal timestamps (identical server timestamps)', () => {
    const ts = '2026-12-19T10:00:00.000Z';
    expect(findOrderingViolation([makeOrder('a', ts), makeOrder('b', ts)])).toBeNull();
  });

  it('accepts strictly descending timestamps', () => {
    expect(
      findOrderingViolation([makeOrder('a', '2026-12-19T10:00:10.000Z'), makeOrder('b', '2026-12-19T10:00:00.000Z')]),
    ).toBeNull();
  });

  it('flags a newer order below an older one', () => {
    const violation = findOrderingViolation([
      makeOrder('a', '2026-12-19T10:00:00.000Z'),
      makeOrder('b', '2026-12-19T10:05:00.000Z'),
    ]);
    expect(violation).toContain('b');
  });

  it('flags violations across a page boundary', () => {
    const previousLast = makeOrder('a', '2026-12-19T10:10:00.000Z');
    const violation = findOrderingViolation([makeOrder('b', '2026-12-19T10:11:00.000Z')], previousLast);
    expect(violation).not.toBeNull();
  });

  it('ignores orders without a parseable timestamp', () => {
    expect(findOrderingViolation([makeOrder('a', ''), makeOrder('b', '2026-12-19T10:00:00.000Z')])).toBeNull();
  });
});

describe('syncRecentOrders — baseline', () => {
  it('fetches exactly page 1 and never walks history on first contact', async () => {
    const server = makeServer([...burst(500), ...seedKnown(20)]);
    let calls = 0;
    const counting: SyncFetchPage = async (pageNumber, pageSize) => {
      calls += 1;
      return server.fetchPage(pageNumber, pageSize);
    };
    const result = await syncRecentOrders({ knownIds: new Set(), fetchPage: counting, baseline: true });
    expect(calls).toBe(1);
    expect(result.pagesFetched).toBe(1);
    expect(result.complete).toBe(true);
    expect(result.newOrders.length).toBe(20); // only page 1, no history
  });
});

describe('syncRecentOrders — steady state', () => {
  it('is exactly one request when page 1 overlaps the known set', async () => {
    const server = makeServer([...burst(1_000), ...seedKnown(20)]);
    let calls = 0;
    const counting: SyncFetchPage = async (pageNumber, pageSize) => {
      calls += 1;
      return server.fetchPage(pageNumber, pageSize);
    };
    // known covers the newest 20 (which are the first 20 burst rows here is
    // not the case — seed the known set from what page 1 actually returns).
    const page1 = await server.fetchPage(1, 20);
    const known = new Set(page1.orders.map((o) => o.id));
    const result = await syncRecentOrders({ knownIds: known, fetchPage: counting });
    expect(calls).toBe(1);
    expect(result.complete).toBe(true);
    expect(result.newOrders).toEqual([]);
    expect(result.pagesFetched).toBe(1);
  });

  it('known set fully covering history stays at one request', async () => {
    const server = makeServer(seedKnown(40));
    let calls = 0;
    const counting: SyncFetchPage = async (pageNumber, pageSize) => {
      calls += 1;
      return server.fetchPage(pageNumber, pageSize);
    };
    const known = new Set(server.rows.map((o) => o.id));
    const result = await syncRecentOrders({ knownIds: known, fetchPage: counting });
    expect(calls).toBe(1);
    expect(result.complete).toBe(true);
    expect(result.newOrders).toEqual([]);
  });
});

describe('syncRecentOrders — bursts', () => {
  it('zero missed orders for burst sizes 1..1000 with bounded page counts', async () => {
    for (const burstSize of [1, 19, 20, 21, 50, 100, 500, 1000]) {
      const server = makeServer([...burst(burstSize), ...seedKnown(20)]);
      const known = knownSet();
      const result = await syncRecentOrders({ knownIds: known, fetchPage: server.fetchPage });

      const newIds = new Set(result.newOrders.map((o) => o.id));
      for (const [id] of burst(burstSize)) {
        expect(newIds.has(id), `burst=${burstSize} missed ${id}`).toBe(true);
      }
      expect(result.complete, `burst=${burstSize} incomplete: ${JSON.stringify(result.warnings)}`).toBe(true);
      // Bounded: no fixed 20/50 caps, but never an unbounded history pull.
      const walkBound = Math.ceil((burstSize + 20) / 20) + 1;
      expect(result.pagesFetched, `burst=${burstSize}`).toBeLessThanOrEqual(walkBound);
      expect(result.pagesFetched).toBeLessThanOrEqual(120);
      // Dedup: every collected id is unique.
      expect(new Set(result.orders.map((o) => o.id)).size).toBe(result.orders.length);
    }
  }, 20_000);

  it('handles identical timestamps without false violations (id-desc tiebreak)', async () => {
    const ts = '2026-12-19T10:00:00.000Z';
    const rows: Array<[string, string]> = [];
    for (let i = 25; i >= 1; i -= 1) rows.push([`same-${String(i).padStart(4, '0')}`, ts]);
    const server = makeServer(rows);
    // Known window = the older 20 ids; the five newest (larger ids) are new.
    const known = new Set(rows.slice(5).map(([id]) => id));
    const result = await syncRecentOrders({ knownIds: known, fetchPage: server.fetchPage });
    expect(result.warnings).toEqual([]);
    expect(result.complete).toBe(true);
    expect(result.newOrders.map((o) => o.id)).toEqual([
      'same-0025', 'same-0024', 'same-0023', 'same-0022', 'same-0021',
    ]);
    expect(result.pagesFetched).toBe(1); // boundary on page 1
  });

  it('picks up an order that arrives on top during the walk (recheck)', async () => {
    const server = makeServer([...burst(40), ...seedKnown(20)]);
    server.insertOnTop = [makeOrder('mid-walk-arrival', '2026-12-19T10:45:00.000Z')];
    const result = await syncRecentOrders({ knownIds: knownSet(), fetchPage: server.fetchPage });
    expect(result.newOrders.some((o) => o.id === 'mid-walk-arrival')).toBe(true);
    expect(result.complete).toBe(true);
  });

  it('dedups duplicated rows in server responses', async () => {
    // Same five ids served twice with identical timestamps (server echo bug).
    const ts = '2026-12-19T10:00:00.000Z';
    const dup: Array<[string, string]> = [];
    for (let copy = 0; copy < 2; copy += 1) {
      for (let i = 5; i >= 1; i -= 1) dup.push([`dup-${String(i).padStart(4, '0')}`, ts]);
    }
    const server = makeServer([...dup, ...seedKnown(20)]);
    const result = await syncRecentOrders({ knownIds: knownSet(), fetchPage: server.fetchPage });
    const ids = result.orders.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.newOrders.length).toBe(5);
  });
});

describe('syncRecentOrders — 100k-order history is never bulk-downloaded', () => {
  it('100k history: baseline and steady state cost exactly 1 request each', async () => {
    // A server holding 100,000 orders (5,000 pages of 20).
    const baseMs = Date.parse('2026-12-15T00:00:00.000Z');
    const bigHistory: Array<[string, string]> = [];
    for (let i = 0; i < 100_000; i += 1) {
      // Strictly descending timestamps, newest first (no wrap-around).
      bigHistory.push([
        `hist-${String(100_000 - i).padStart(6, '0')}`,
        new Date(baseMs - i * 1_000).toISOString(),
      ]);
    }
    const server = makeServer(bigHistory);

    // 1) First contact: page 1 only — no history walk.
    let calls = 0;
    const counting: SyncFetchPage = async (pageNumber, pageSize) => {
      calls += 1;
      return server.fetchPage(pageNumber, pageSize);
    };
    const baseline = await syncRecentOrders({ knownIds: new Set(), fetchPage: counting, baseline: true });
    expect(calls).toBe(1);
    expect(baseline.complete).toBe(true);
    expect(baseline.orders.length).toBe(20);

    // 2) Steady state: the known window overlaps page 1 → 1 request.
    calls = 0;
    const known = new Set(baseline.orders.map((o) => o.id));
    const steady = await syncRecentOrders({ knownIds: known, fetchPage: counting });
    expect(calls).toBe(1);
    expect(steady.complete).toBe(true);
    expect(steady.newOrders).toEqual([]);

    // 3) A 50-order burst at the top: bounded walk (≤ 6 pages), zero misses.
    calls = 0;
    const fresh = makeServer([...burst(50), ...bigHistory]);
    const countingFresh: SyncFetchPage = async (pageNumber, pageSize) => {
      calls += 1;
      return fresh.fetchPage(pageNumber, pageSize);
    };
    const burstResult = await syncRecentOrders({ knownIds: known, fetchPage: countingFresh });
    expect(calls).toBeLessThanOrEqual(6);
    expect(burstResult.complete).toBe(true);
    expect(burstResult.newOrders.length).toBe(50);
  }, 30_000);
});

describe('syncRecentOrders — failures refuse checkpoint advancement', () => {
  it('page failure mid-walk → complete=false with page-failure warning', async () => {
    const server = makeServer([...burst(60), ...seedKnown(20)]);
    let calls = 0;
    const flaky: SyncFetchPage = async (pageNumber, pageSize) => {
      calls += 1;
      if (calls === 2) throw new Error('boom');
      return server.fetchPage(pageNumber, pageSize);
    };
    const result = await syncRecentOrders({ knownIds: knownSet(), fetchPage: flaky });
    expect(result.complete).toBe(false);
    expect(result.warnings.some((w) => w.kind === 'page-failure')).toBe(true);
  });

  it('ordering violation on page 1 → immediate refusal, nothing collected', async () => {
    const server = makeServer([...burst(30), ...seedKnown(20)]);
    server.rows.unshift(makeOrder('old-9999', '2020-01-01T00:00:00.000Z'));
    const known = new Set([...knownSet(), 'old-9999']);
    const result = await syncRecentOrders({ knownIds: known, fetchPage: server.fetchPage });
    expect(result.complete).toBe(false);
    expect(result.warnings.some((w) => w.kind === 'ordering-violation')).toBe(true);
    expect(result.orders).toEqual([]);
  });

  it('ordering violation across pages → complete=false', async () => {
    const server = makeServer([...burst(40), ...seedKnown(20)]);
    // Corrupt page 2 ordering: an old row is pushed to the top of page 2.
    const original = server.fetchPage;
    server.fetchPage = async (pageNumber, pageSize) => {
      const page = await original(pageNumber, pageSize);
      if (pageNumber === 2) page.orders.unshift(makeOrder('old-0000', '2019-01-01T00:00:00.000Z'));
      return page;
    };
    const result = await syncRecentOrders({ knownIds: knownSet(), fetchPage: server.fetchPage });
    expect(result.complete).toBe(false);
    expect(result.warnings.some((w) => w.kind === 'ordering-violation')).toBe(true);
  });

  it('maxPages bound degrades visibly instead of downloading everything', async () => {
    const endless: SyncFetchPage = async (pageNumber, pageSize) => ({
      orders: Array.from({ length: pageSize }, (_, i) => makeOrder(`x-${pageNumber}-${i}`, '2026-12-19T10:00:00.000Z')),
      totalCount: 1_000_000,
    });
    const result = await syncRecentOrders({ knownIds: new Set(['never-matches']), fetchPage: endless, maxPages: 5 });
    expect(result.complete).toBe(false);
    expect(result.warnings.some((w) => w.kind === 'max-pages')).toBe(true);
    expect(result.pagesFetched).toBeLessThanOrEqual(7); // 5 walk + recheck bound
  });

  it('first-page failure → incomplete with zero results', async () => {
    const result = await syncRecentOrders({
      knownIds: new Set(),
      fetchPage: async () => {
        throw new Error('network down');
      },
    });
    expect(result.complete).toBe(false);
    expect(result.pagesFetched).toBe(0);
    expect(result.orders).toEqual([]);
  });

  it('empty result set counts as end of data', async () => {
    const result = await syncRecentOrders({
      knownIds: knownSet(),
      fetchPage: async () => ({ orders: [], totalCount: 0 }),
    });
    expect(result.complete).toBe(true);
    expect(result.newOrders).toEqual([]);
  });

  it('short final page completes without needing the known set', async () => {
    const server = makeServer([...burst(7), ...seedKnown(20)]);
    const result = await syncRecentOrders({ knownIds: knownSet(), fetchPage: server.fetchPage });
    expect(result.complete).toBe(true);
    expect(result.newOrders.length).toBe(7);
  });
});
