import { useCallback, useEffect, useRef, useState } from 'react';
import { appCache, type SwrCache } from './swrCache';

export interface UseSwrQueryOptions {
  /** Fresh window for this key. Defaults to the cache default (5 min). */
  ttlMs?: number;
  /** When false the hook neither fetches nor subscribes. */
  enabled?: boolean;
  /** Cache instance — injectable for tests. */
  cache?: SwrCache;
}

export interface UseSwrQueryResult<T> {
  data: T | null;
  error: unknown;
  /** No data yet and the first request is running (skeleton state). */
  isLoading: boolean;
  /** A background revalidation is running. */
  isValidating: boolean;
  /** Force a network round-trip (refresh buttons). */
  refresh: () => Promise<void>;
  /**
   * Local update (e.g. after a mutation) written straight into the cache.
   * When the updater receives `null` as the current value (the entry was
   * just invalidated and a refetch is already in flight) it may return
   * `null`/`undefined` to skip the write entirely — fabricating a value
   * from `null` (e.g. `(current ?? []).map(...)`) would clobber the cache
   * with an empty list that stays "fresh" for the whole TTL.
   */
  mutate: (updater: T | ((current: T | null) => T | null | undefined)) => void;
}

/**
 * Stale-while-revalidate binding for React:
 * - serves a cached value instantly (stale values included),
 * - revalidates only when the entry is missing or past its TTL,
 * - refetches automatically when the key is invalidated elsewhere
 *   (mutation invalidation, cross-tab invalidation, session change) while
 *   keeping the last data visible until the new value lands,
 * - revalidates when the tab becomes visible again — the freshness check
 *   makes that request-free while data is fresh (no focus request storms),
 * - shares one in-flight request across every mounted consumer of the key.
 */
export function useSwrQuery<T>(
  key: string | null,
  fetcher: (signal: AbortSignal) => Promise<T>,
  options: UseSwrQueryOptions = {},
): UseSwrQueryResult<T> {
  const { enabled = true, cache = appCache } = options;
  const active = enabled && key !== null;

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const ttlRef = useRef(options.ttlMs);
  ttlRef.current = options.ttlMs;

  const [data, setData] = useState<T | null>(() => (key ? cache.cachedValue<T>(key) : null));
  const [error, setError] = useState<unknown>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [initialized, setInitialized] = useState(
    () => key !== null && cache.snapshot(key)?.hasValue === true,
  );
  const mountedRef = useRef(true);
  // Mirror of the last applied data so a failed background revalidation can
  // keep showing it instead of blanking a populated list.
  const dataRef = useRef<T | null>(data);
  const applyData = useCallback((value: T | null) => {
    dataRef.current = value;
    setData(value);
  }, []);

  const run = useCallback(
    async (cacheKey: string, force: boolean) => {
      if (!mountedRef.current) return;
      setIsValidating(true);
      try {
        const value = await cache.revalidate<T>(cacheKey, (signal) => fetcherRef.current(signal), {
          force,
          ttlMs: ttlRef.current,
        });
        if (mountedRef.current) {
          applyData(value);
          setError(null);
          setInitialized(true);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        // Aborted callers keep their previous data — the shared request or
        // a later refresh owns the next update.
        if ((err as { kind?: string })?.kind !== 'aborted') {
          setError(err);
          const snap = cache.snapshot<T>(cacheKey);
          if (snap?.hasValue) {
            applyData(snap.value as T);
          } else if (dataRef.current === null) {
            // Nothing was ever loaded — surface the empty state.
            applyData(null);
          }
          // Otherwise keep the previously displayed data: a failed
          // background revalidation must never blank a populated list
          // (the error is still exposed via `error`).
          setInitialized(true);
        }
      } finally {
        if (mountedRef.current) setIsValidating(false);
      }
    },
    [cache, applyData],
  );

  // Subscribe to the key: invalidations from mutations, other components,
  // other tabs and session changes all flow through cache notifications.
  useEffect(() => {
    mountedRef.current = true;
    if (!active || !key) return undefined;
    const cacheKey = key;
    const unsubscribe = cache.subscribe(cacheKey, () => {
      if (!mountedRef.current) return;
      const snap = cache.snapshot<T>(cacheKey);
      if (snap?.hasValue) {
        applyData(snap.value as T);
        setError(null);
        setInitialized(true);
      } else if (snap?.error) {
        setError(snap.error);
      } else if (!snap) {
        // Entry vanished (invalidate / logout): refetch so the view heals.
        // Previous data stays on screen until the new value lands.
        void run(cacheKey, false);
      }
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, [active, key, cache, run, applyData]);

  // Initial read / stale revalidation when the key changes.
  useEffect(() => {
    if (!active || !key) return;
    const cacheKey = key;
    const snap = cache.snapshot<T>(cacheKey);
    if (!snap) {
      void run(cacheKey, false);
    } else if (!snap.isFresh) {
      if (snap.hasValue) applyData(snap.value as T);
      void run(cacheKey, false);
    } else if (snap.hasValue) {
      applyData(snap.value as T);
      setInitialized(true);
    }
    // Fresh error entries: surface the cached failure without a request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, cache]);

  // Revalidate once when the tab becomes visible again (freshness-checked).
  useEffect(() => {
    if (!active || !key) return undefined;
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void run(key, false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [active, key, run]);

  const refresh = useCallback(async () => {
    if (!key) return;
    await run(key, true);
  }, [key, run]);

  const mutate = useCallback(
    (updater: T | ((current: T | null) => T | null | undefined)) => {
      if (!key) return;
      const current = cache.cachedValue<T>(key);
      const next =
        typeof updater === 'function'
          ? (updater as (value: T | null) => T | null | undefined)(current)
          : updater;
      // Null/undefined patch result = "nothing sensible to write" (the
      // common case right after an invalidation deleted the entry).
      // Skipping the write lets the in-flight refetch stay authoritative
      // instead of replacing the list with a fabricated empty value.
      if (next === null || next === undefined) return;
      cache.put(key, next, { ttlMs: ttlRef.current });
    },
    [key, cache],
  );

  return {
    data,
    error,
    isLoading: active && !initialized,
    isValidating,
    refresh,
    mutate,
  };
}
