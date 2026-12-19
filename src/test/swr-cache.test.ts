import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SwrCache } from '../lib/cache/swrCache';
import { ApiError } from '../lib/api/errors';

/**
 * Centralized SWR cache contract: dedup, TTL freshness, stale-serve,
 * invalidation, LRU, negative caching rules, session-epoch protection,
 * subscriber notifications and caller AbortSignal isolation.
 */

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SwrCache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves fresh entries without a network request', async () => {
    const cache = new SwrCache();
    const fetcher = vi.fn().mockResolvedValue('value');
    await cache.revalidate('k', fetcher, { ttlMs: 60_000 });
    await cache.revalidate('k', fetcher, { ttlMs: 60_000 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.stats().networkRequests).toBe(1);
    expect(cache.stats().hits).toBe(1);
  });

  it('expires entries after the TTL and refetches', async () => {
    const cache = new SwrCache();
    const fetcher = vi.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('b');
    expect(await cache.revalidate('k', fetcher, { ttlMs: 60_000 })).toBe('a');
    vi.advanceTimersByTime(60_001);
    expect(await cache.revalidate('k', fetcher, { ttlMs: 60_000 })).toBe('b');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('serves stale values immediately while revalidating (SWR)', async () => {
    const cache = new SwrCache();
    await cache.revalidate('k', async () => 'stale', { ttlMs: 1_000 });
    vi.advanceTimersByTime(2_000);
    const snap = cache.snapshot<string>('k');
    expect(snap?.hasValue).toBe(true);
    expect(snap?.isFresh).toBe(false);
    expect(snap?.value).toBe('stale');
    const next = deferred<string>();
    const inFlight = cache.revalidate('k', () => next.promise, { ttlMs: 1_000 });
    // Stale value is readable synchronously while the fetch runs.
    expect(cache.cachedValue<string>('k')).toBe('stale');
    next.resolve('fresh');
    expect(await inFlight).toBe('fresh');
  });

  it('deduplicates concurrent in-flight requests for the same key', async () => {
    const cache = new SwrCache();
    const next = deferred<string>();
    const fetcher = vi.fn(() => next.promise);
    const a = cache.revalidate('k', fetcher);
    const b = cache.revalidate('k', fetcher);
    const c = cache.revalidate('k', fetcher);
    next.resolve('shared');
    expect(await Promise.all([a, b, c])).toEqual(['shared', 'shared', 'shared']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.stats().networkRequests).toBe(1);
  });

  it('shares cached data across consumers and notifies subscribers', async () => {
    const cache = new SwrCache();
    const listener = vi.fn();
    const unsubscribe = cache.subscribe('k', listener);
    await cache.revalidate('k', async () => 42);
    expect(listener).toHaveBeenCalledTimes(1);
    cache.invalidate('k');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    await cache.revalidate('k', async () => 43);
    expect(listener).toHaveBeenCalledTimes(2); // unsubscribed
    expect(cache.cachedValue<number>('k')).toBe(43);
  });

  it('invalidates by prefix', async () => {
    const cache = new SwrCache();
    await cache.revalidate('admin.stores:list', async () => 1);
    await cache.revalidate('admin.stores:detail', async () => 2);
    await cache.revalidate('admin.users:all', async () => 3);
    cache.invalidate('admin.stores');
    expect(cache.snapshot('admin.stores:list')).toBeNull();
    expect(cache.snapshot('admin.stores:detail')).toBeNull();
    expect(cache.snapshot('admin.users:all')).not.toBeNull();
  });

  it('evicts the least-recently-used entries beyond maxEntries', async () => {
    const cache = new SwrCache({ maxEntries: 2 });
    await cache.revalidate('a', async () => 1);
    await cache.revalidate('b', async () => 2);
    await cache.revalidate('a', async () => 1); // touch a → b is oldest
    await cache.revalidate('c', async () => 3);
    expect(cache.snapshot('b')).toBeNull();
    expect(cache.snapshot('a')).not.toBeNull();
    expect(cache.snapshot('c')).not.toBeNull();
  });

  it('negatively caches 403/404 failures only until the negative TTL', async () => {
    const cache = new SwrCache();
    const fetcher = vi.fn().mockRejectedValue(new ApiError('forbidden', 'no', 403));
    await expect(cache.revalidate('k', fetcher, { negativeTtlMs: 5_000 })).rejects.toThrow();
    // Second read inside the negative window: no network.
    await expect(cache.revalidate('k', fetcher, { negativeTtlMs: 5_000 })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_001);
    await expect(cache.revalidate('k', fetcher, { negativeTtlMs: 5_000 })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('never caches 401 authentication failures', async () => {
    const cache = new SwrCache();
    const fetcher = vi.fn().mockRejectedValue(new ApiError('unauthorized', 'auth', 401));
    await expect(cache.revalidate('k', fetcher)).rejects.toThrow();
    await expect(cache.revalidate('k', fetcher)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cache.snapshot('k')).toBeNull();
  });

  it('never caches network failures', async () => {
    const cache = new SwrCache();
    const fetcher = vi.fn().mockRejectedValue(new ApiError('network', 'offline'));
    await expect(cache.revalidate('k', fetcher)).rejects.toThrow();
    await expect(cache.revalidate('k', fetcher)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('drops responses that resolve after a session change (epoch protection)', async () => {
    const cache = new SwrCache();
    const next = deferred<string>();
    const pending = cache.revalidate('k', () => next.promise);
    const failure = pending.catch((error: ApiError) => error.kind);
    cache.beginSession(); // logout / account switch
    next.resolve('stale-session-value');
    expect(await failure).toBe('aborted');
    expect(cache.snapshot('k')).toBeNull();
    // A fresh read after the session change fetches new data.
    expect(await cache.revalidate('k', async () => 'new-session')).toBe('new-session');
  });

  it('clears everything and notifies subscribers on beginSession', async () => {
    const cache = new SwrCache();
    await cache.revalidate('k', async () => 'v');
    const listener = vi.fn();
    cache.subscribe('k', listener);
    cache.beginSession();
    expect(cache.snapshot('k')).toBeNull();
    expect(listener).toHaveBeenCalled();
  });

  it('isolates caller aborts: one aborting caller never cancels another', async () => {
    const cache = new SwrCache();
    const next = deferred<string>();
    const fetcher = vi.fn(() => next.promise);
    const controller = new AbortController();
    const withSignal = cache.revalidate('k', fetcher, { signal: controller.signal });
    const durable = cache.revalidate('k', fetcher);
    const failure = withSignal.catch((error: ApiError) => error.kind);
    controller.abort();
    expect(await failure).toBe('aborted');
    // The shared request is still alive for the durable waiter.
    next.resolve('still-works');
    expect(await durable).toBe('still-works');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('cancels the shared request when the last abortable waiter aborts', async () => {
    const cache = new SwrCache();
    const observed: { signal: AbortSignal | null } = { signal: null };
    const fetcher = vi.fn((signal: AbortSignal) => {
      observed.signal = signal;
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new ApiError('timeout', 'aborted')));
      });
    });
    const controller = new AbortController();
    const pending = cache.revalidate('k', fetcher, { signal: controller.signal });
    const failure = pending.catch((error: ApiError) => error.kind);
    controller.abort();
    expect(await failure).toBe('aborted');
    expect(observed.signal?.aborted).toBe(true);
    expect(cache.stats().inFlight).toBe(0);
  });

  it('force bypasses freshness but still dedups with an in-flight request', async () => {
    const cache = new SwrCache();
    const fetcher = vi.fn().mockResolvedValue('v');
    await cache.revalidate('k', fetcher, { ttlMs: 60_000 });
    await cache.revalidate('k', fetcher, { ttlMs: 60_000, force: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const next = deferred<string>();
    const slow = vi.fn(() => next.promise);
    const p1 = cache.revalidate('k', slow, { force: true });
    const p2 = cache.revalidate('k', slow, { force: true });
    next.resolve('x');
    await Promise.all([p1, p2]);
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it('tracks request statistics for benchmarks', async () => {
    const cache = new SwrCache();
    cache.resetStats();
    await cache.revalidate('a', async () => 1);
    await cache.revalidate('a', async () => 1);
    await cache.revalidate('b', async () => 2);
    const stats = cache.stats();
    expect(stats.networkRequests).toBe(2);
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(2);
    expect(stats.entries).toBe(2);
  });

  it('put writes values directly under the current epoch', async () => {
    const cache = new SwrCache();
    cache.put('k', 'manual', { ttlMs: 60_000 });
    expect(cache.cachedValue<string>('k')).toBe('manual');
    cache.beginSession();
    expect(cache.cachedValue<string>('k')).toBeNull();
  });
});
