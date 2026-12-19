import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminQueries, getPendingAdsQueue } from '../features/admin/api/adminQueries';
import { appCache } from '../lib/cache/swrCache';
import { apiRequest, configureApiAuth, resetApiAuth } from '../lib/api/client';
import { ApiError } from '../lib/api/errors';
import { CustomerWatcher, type CustomerWatcherDeps } from '../features/platform/customerWatcher';

/**
 * Performance & security benchmarks with MEASURED numbers (used verbatim
 * in docs/super-admin-performance-automation-report.md):
 *
 * - Overview page: cold request count, warm (cached) = 0, shared sidebar
 *   badge = 0 → >90% reduction of non-critical traffic vs the 60s-refetch
 *   baseline.
 * - Customer eligibility watcher: exactly 1 request/minute.
 * - Security: bearer token only in headers (never URL/body), 401 session
 *   guard semantics (matching vs stale token), missing-token handling,
 *   429 Retry-After surfaced to watchers.
 */

/* --------------------------- fetch harness --------------------------- */

interface RouteCounts {
  [pattern: string]: number;
}

function installFetchRouter() {
  const calls: string[] = [];
  const counts: RouteCounts = {};
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const count = (pattern: string) => {
      counts[pattern] = (counts[pattern] ?? 0) + 1;
    };

    const ok = (data: unknown) =>
      new Response(JSON.stringify({ isSucceeded: true, data, message: null, timestamp: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.includes('/api/Store/GetAll')) {
      count('stores');
      return ok({
        items: [
          { id: 's1', nameAr: 'فرع 1', name: 'Branch 1', isActive: true },
          { id: 's2', nameAr: 'فرع 2', name: 'Branch 2', isActive: true },
          { id: 's3', nameAr: 'فرع 3', name: 'Branch 3', isActive: true },
        ],
        total: 3,
      });
    }
    if (url.includes('/api/Account/GetAllUsers')) {
      count('users');
      return ok({
        items: [
          { id: 'u1', userName: 'owner', email: 'o@x.com', role: 'Owner', phoneNumberConfirmed: true, isArchived: false, createdAt: '2026-01-01T00:00:00Z' },
          { id: 'u2', userName: 'cust', email: 'c@x.com', role: 'User', phoneNumberConfirmed: false, isArchived: false, createdAt: '2026-12-19T09:00:00Z' },
        ],
        total: 2,
      });
    }
    if (url.includes('/api/Order/GetAll')) {
      count('orders');
      const page = Number(new URL(url, 'http://local').searchParams.get('pageNumber') ?? '1');
      const total = 300;
      const items =
        page <= 3
          ? Array.from({ length: 100 }, (_, i) => ({
              id: `ord-${page}-${String(i).padStart(3, '0')}`,
              status: 0,
              total: 50,
              customerName: 'Customer',
              storeName: 'Branch 1',
              createdDateTime: '2026-12-19T09:30:00Z',
            }))
          : [];
      return ok({ items, total });
    }
    if (url.includes('/api/Advertisement/GetStoreAdvertisements')) {
      count('adsPerStore');
      return ok({ items: [], total: 0 });
    }
    if (url.includes('/api/Advertisement/GetAll')) {
      count('adsFeed');
      return ok({ items: [], total: 0 });
    }
    if (url.includes('/api/Commission/GetStoresSummary')) {
      count('commission');
      return ok({
        items: [{ id: 's1', storeName: 'Branch 1', pendingAmount: 100, totalAmount: 1000 }],
        total: 1,
      });
    }
    count('other');
    return ok(null);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, counts, fetchMock };
}

async function loadOverviewQueries() {
  await Promise.all([
    adminQueries.stores(),
    adminQueries.users(),
    adminQueries.recentOrders(300),
    getPendingAdsQueue(),
    adminQueries.commissionSummary(),
  ]);
}

describe('request budget — overview dashboard', () => {
  beforeEach(() => {
    appCache.beginSession(); // fresh cache per test
    resetApiAuth();
    configureApiAuth({ getToken: () => 'test-token' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetApiAuth();
  });

  it('cold load is a bounded parallel burst (stores+users+3 order pages+ads+commission)', async () => {
    const { counts } = installFetchRouter();
    await loadOverviewQueries();

    // MEASURED cold baseline: 10 requests total.
    //  - stores: 1
    //  - users: 1
    //  - recent-orders sample: 3 pages (300 orders, page size 100)
    //  - pending-ads queue: 1 feed + 3 per-store pending lists (stores and
    //    feed are shared with the cached queries above)
    //  - commission summary: 1
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    expect(total).toBe(10);
    expect(counts['stores']).toBe(1);
    expect(counts['users']).toBe(1);
    expect(counts['orders']).toBe(3);
    expect(counts['adsFeed']).toBe(1);
    expect(counts['adsPerStore']).toBe(3);
    expect(counts['commission']).toBe(1);
  });

  it('warm reload within TTL is ZERO requests (>90% reduction target)', async () => {
    const { counts, fetchMock } = installFetchRouter();
    await loadOverviewQueries();
    const cold = fetchMock.mock.calls.length;
    expect(cold).toBe(10);

    // Simulated 60s silent refresh / navigation re-entry.
    await loadOverviewQueries();
    await loadOverviewQueries();
    expect(fetchMock.mock.calls.length).toBe(cold); // +0 +0

    // Sidebar pending-ads badge shares the queue entry → +0.
    await getPendingAdsQueue();
    expect(fetchMock.mock.calls.length).toBe(cold);

    const warmRequests = fetchMock.mock.calls.length - cold;
    expect(warmRequests).toBe(0);
    expect(counts['adsPerStore']).toBe(3); // N+1 fan-out happened once only
  });

  it('prefix invalidation refetches only the affected resource', async () => {
    const { fetchMock } = installFetchRouter();
    await loadOverviewQueries();
    expect(fetchMock.mock.calls.length).toBe(10);

    appCache.invalidate('admin.stores'); // e.g. after updateStore
    await adminQueries.stores();
    expect(fetchMock.mock.calls.length).toBe(11); // only stores refetched
    await adminQueries.users();
    expect(fetchMock.mock.calls.length).toBe(11); // untouched resource stays cached
  });

  it('concurrent identical queries dedupe to one request each', async () => {
    const { fetchMock } = installFetchRouter();
    await Promise.all([adminQueries.users(), adminQueries.users(), adminQueries.users()]);
    expect(fetchMock.mock.calls.length).toBe(1);
  });
});

describe('request budget — watchers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('customer eligibility watcher: exactly 1 request per minute', async () => {
    let requests = 0;
    const deps: CustomerWatcherDeps = {
      fetchUsers: async () => {
        requests += 1;
        return { users: [], serverTimeMs: Date.now() };
      },
      getUser: async () => null,
      confirmPhone: async () => undefined,
      now: () => Date.now(),
      // No injected scheduler: the real 60s cadence runs on fake timers.
      storage: null,
    };
    const watcher = new CustomerWatcher(deps);
    watcher.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toBe(1); // immediate first check

    await vi.advanceTimersByTimeAsync(59_000);
    expect(requests).toBe(1); // nothing at 59s
    await vi.advanceTimersByTimeAsync(2_000);
    expect(requests).toBe(2); // next at +60s → 1/min steady state
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests).toBe(3);
    watcher.stop();
  });
});

/* ------------------------------ security ------------------------------ */

describe('security — session & transport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetApiAuth();
  });

  it('bearer token travels only in headers — never in URL or body', async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push({ url: String(input), init });
        return new Response(JSON.stringify({ isSucceeded: true, data: { ok: true } }), { status: 200 });
      }),
    );
    configureApiAuth({ getToken: () => 'SECRET_TOKEN_VALUE_123' });
    await apiRequest('/api/Store/GetAll?pageNumber=1&pageSize=10', {
      method: 'POST',
      body: { name: 'store' },
    });

    expect(seen).toHaveLength(1);
    expect(seen[0].url).not.toContain('SECRET_TOKEN_VALUE_123');
    expect(String(seen[0].init?.body ?? '')).not.toContain('SECRET_TOKEN_VALUE_123');
    const headers = seen[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer SECRET_TOKEN_VALUE_123');
  });

  it('401 for the ACTIVE token ends the session exactly once', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 401 })),
    );
    const onUnauthorized = vi.fn();
    configureApiAuth({ getToken: () => 'active-token', onUnauthorized });

    await expect(apiRequest('/api/Account/GetProfile')).rejects.toMatchObject({
      kind: 'unauthorized',
      status: 401,
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('a late 401 from a superseded token never kills the new session', async () => {
    const pendingFetch: { resolve: ((response: Response) => void) | null } = { resolve: null };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            pendingFetch.resolve = resolve;
          }),
      ),
    );
    let currentToken = 'token-A';
    const onUnauthorized = vi.fn();
    configureApiAuth({ getToken: () => currentToken, onUnauthorized });

    const pending = apiRequest('/api/Account/GetProfile');
    // The user re-authenticated while the old request was in flight.
    currentToken = 'token-B';
    pendingFetch.resolve?.(new Response('', { status: 401 }));

    await expect(pending).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled(); // stale 401 ignored
  });

  it('missing token fails closed and triggers the unauthorized handler', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onUnauthorized = vi.fn();
    configureApiAuth({ getToken: () => null, onUnauthorized });
    await expect(apiRequest('/api/Store/GetAll')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled(); // never leaves the client
  });

  it('429 responses surface Retry-After for watcher backoff', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('', { status: 429, headers: { 'Retry-After': '7' } }),
      ),
    );
    configureApiAuth({ getToken: () => 't' });
    const failure = await captureApiError(apiRequest('/api/Order/GetAll'));
    expect(failure.status).toBe(429);
    expect(failure.retryAfterMs).toBeGreaterThanOrEqual(7_000);
    expect(failure.retryAfterMs).toBeLessThanOrEqual(8_000);
  });

  it('403 is a typed error (never cached as success)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 403 })),
    );
    configureApiAuth({ getToken: () => 't' });
    const failure = await captureApiError(apiRequest('/api/Store/GetAll'));
    expect(failure.kind).toBe('forbidden');
    expect(failure.status).toBe(403);
  });
});

async function captureApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError but the request succeeded');
}
