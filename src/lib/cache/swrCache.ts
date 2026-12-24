import { ApiError, isApiError } from '../api/errors';

/**
 * Centralized Stale-While-Revalidate cache for the Super Admin console.
 *
 * Guarantees:
 * - Synchronous in-flight deduplication: concurrent `revalidate` calls for
 *   the same key share ONE network request.
 * - Shared data: every component reading a key sees the same entry.
 * - Configurable per-key TTLs (fresh window) and negative TTLs.
 * - Caller AbortSignal isolation: one caller aborting never cancels a
 *   request another caller is still waiting on; the shared request is only
 *   aborted when every abortable waiter has aborted.
 * - Exact and prefix-based invalidation.
 * - LRU eviction (insertion-ordered Map) with a hard entry cap.
 * - Session-epoch protection: responses that resolve after a session change
 *   (logout / account switch) are discarded and can never repopulate the
 *   cache.
 * - Subscriber notifications for every write, invalidation and clear.
 * - Negative caching ONLY for non-transient 403/404 lookups — never for 401
 *   or other authentication failures, so security problems stay visible.
 */

export interface SwrCacheOptions {
  /** Maximum number of positive entries kept before LRU eviction. */
  maxEntries?: number;
  /** Default fresh window when a key has no explicit TTL. */
  defaultTtlMs?: number;
  /** Default negative-cache TTL for 403/404 failures. */
  defaultNegativeTtlMs?: number;
}

export interface RevalidateOptions {
  /** Fresh window for this write. Defaults to the cache default. */
  ttlMs?: number;
  /** Negative TTL for this key's 403/404 failures. */
  negativeTtlMs?: number;
  /** Skip the freshness check and always hit the network. */
  force?: boolean;
  /** Caller isolation signal — see module docs. */
  signal?: AbortSignal;
}

export interface CacheSnapshot<T> {
  value: T | undefined;
  error: ApiError | undefined;
  storedAt: number;
  /** Entry is inside its fresh window (no network needed). */
  isFresh: boolean;
  /** Entry exists and is a successful value (may be stale). */
  hasValue: boolean;
}

export interface CacheStats {
  entries: number;
  inFlight: number;
  hits: number;
  misses: number;
  /** Total network fetches started by this cache (benchmark counter). */
  networkRequests: number;
}

interface Entry {
  value?: unknown;
  error?: ApiError;
  negative: boolean;
  storedAt: number;
  ttlMs: number;
  epoch: number;
}

interface InFlight {
  promise: Promise<unknown>;
  controller: AbortController;
  epoch: number;
  /** Waiters without an AbortSignal — they can never cancel the request. */
  durableWaiters: number;
  /** Waiters with an AbortSignal — each abort decrements this. */
  abortableWaiters: number;
}

type Subscriber = () => void;

const ABORTED_ERROR = () => new ApiError('aborted', 'The request was superseded before it finished.');

function defaultIsNegativeCacheable(error: unknown): error is ApiError {
  return isApiError(error) && (error.status === 403 || error.status === 404);
}

export class SwrCache {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, InFlight>();
  private readonly subscribers = new Map<string, Set<Subscriber>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly defaultNegativeTtlMs: number;

  /** Keys whose fetcher is being invoked right now (re-entrancy guard). */
  private readonly starting = new Set<string>();

  private epoch = 0;
  private hits = 0;
  private misses = 0;
  private networkRequests = 0;
  private invalidationListener: ((prefix: string) => void) | null = null;

  /**
   * Notified on every `invalidate` so the runtime can mirror the
   * invalidation to other tabs over BroadcastChannel. The mirror itself
   * never re-triggers (own-tab messages are ignored by the bus).
   */
  setInvalidationListener(listener: ((prefix: string) => void) | null): void {
    this.invalidationListener = listener;
  }

  constructor(options: SwrCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? 250;
    this.defaultTtlMs = options.defaultTtlMs ?? 5 * 60_000;
    this.defaultNegativeTtlMs = options.defaultNegativeTtlMs ?? 60_000;
  }

  /**
   * Starts a new authenticated session: bumps the epoch, aborts every
   * in-flight request, drops all entries and notifies subscribers so views
   * refetch. Called on login and on logout/account switch — stale responses
   * from the previous epoch can never repopulate this cache.
   */
  beginSession(): number {
    this.epoch += 1;
    for (const flight of this.inFlight.values()) {
      flight.controller.abort();
    }
    this.inFlight.clear();
    this.entries.clear();
    this.notifyAll();
    return this.epoch;
  }

  getEpoch(): number {
    return this.epoch;
  }

  /** Drops everything without changing the epoch (e.g. manual reset). */
  clear(): void {
    for (const flight of this.inFlight.values()) {
      flight.controller.abort();
    }
    this.inFlight.clear();
    this.entries.clear();
    this.notifyAll();
  }

  /**
   * Synchronous snapshot for the requested key. Stale successful values are
   * returned (`isFresh: false`) so callers can serve-while-revalidate.
   */
  snapshot<T>(key: string): CacheSnapshot<T> | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    const age = this.now() - entry.storedAt;
    if (entry.negative) {
      const fresh = age <= entry.ttlMs;
      return {
        value: undefined,
        error: entry.error,
        storedAt: entry.storedAt,
        isFresh: fresh && age <= entry.ttlMs,
        hasValue: false,
      };
    }
    return {
      value: entry.value as T,
      error: undefined,
      storedAt: entry.storedAt,
      isFresh: age <= entry.ttlMs,
      hasValue: true,
    };
  }

  /** Fresh successful value only — null when missing or stale. */
  freshValue<T>(key: string): T | null {
    const snap = this.snapshot<T>(key);
    return snap && snap.hasValue && snap.isFresh ? (snap.value as T) : null;
  }

  /**
   * Returns a cached successful value (stale allowed) when one exists and
   * no negative entry is active. Used by hooks for instant stale-serve.
   */
  cachedValue<T>(key: string): T | null {
    const snap = this.snapshot<T>(key);
    if (!snap || !snap.hasValue) return null;
    if (snap.error) return null;
    return snap.value as T;
  }

  /**
   * The one read path: serves fresh entries without network, joins an
   * in-flight request, otherwise fetches (serving a stale value to other
   * subscribers while the revalidation runs).
   */
  async revalidate<T>(
    key: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    options: RevalidateOptions = {},
  ): Promise<T> {
    const { ttlMs = this.defaultTtlMs, negativeTtlMs = this.defaultNegativeTtlMs, force = false, signal } = options;

    if (signal?.aborted) {
      throw ABORTED_ERROR();
    }

    // A fetcher may itself read through the cache with the SAME key (e.g.
    // useSwrQuery(key, () => adminQueries.users())). That inner call must run
    // its own fetcher: joining the flight that is still being started would
    // resolve to `undefined` without any request, caching an empty list.
    if (this.starting.has(key)) {
      return fetcher(signal ?? new AbortController().signal);
    }

    const entry = this.entries.get(key);
    if (entry && !force) {
      const age = this.now() - entry.storedAt;
      if (entry.negative) {
        if (age <= entry.ttlMs) {
          this.hits += 1;
          throw entry.error ?? new ApiError('forbidden', 'Cached failure.');
        }
      } else if (age <= entry.ttlMs) {
        this.hits += 1;
        // LRU: a fresh read refreshes the entry's recency.
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry.value as T;
      }
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      this.hits += 1;
      return this.joinInFlight<T>(key, existing, signal);
    }

    this.misses += 1;
    return this.startFetch<T>(key, fetcher, { ttlMs, negativeTtlMs, signal });
  }

  /** Stores a value directly (watchers, mutations) under the current epoch. */
  put<T>(key: string, value: T, options: { ttlMs?: number } = {}): void {
    this.write(key, {
      value,
      negative: false,
      storedAt: this.now(),
      ttlMs: options.ttlMs ?? this.defaultTtlMs,
      epoch: this.epoch,
    });
  }

  /**
   * Invalidates one key or every key under a prefix (`admin.stores` hits
   * `admin.stores:list` and `admin.stores:detail:x`). Subscribers are
   * notified so mounted views refetch on their next read.
   */
  invalidate(prefix: string): void {
    const matched: string[] = [];
    for (const key of this.entries.keys()) {
      if (key === prefix || key.startsWith(prefix)) matched.push(key);
    }
    for (const key of matched) {
      this.entries.delete(key);
      this.notify(key);
    }
    if (matched.length > 0) {
      try {
        this.invalidationListener?.(prefix);
      } catch {
        /* listener failures never break invalidation */
      }
    }
  }

  subscribe(key: string, subscriber: Subscriber): () => void {
    let set = this.subscribers.get(key);
    if (!set) {
      set = new Set();
      this.subscribers.set(key, set);
    }
    set.add(subscriber);
    return () => {
      const current = this.subscribers.get(key);
      if (!current) return;
      current.delete(subscriber);
      if (current.size === 0) this.subscribers.delete(key);
    };
  }

  stats(): CacheStats {
    return {
      entries: this.entries.size,
      inFlight: this.inFlight.size,
      hits: this.hits,
      misses: this.misses,
      networkRequests: this.networkRequests,
    };
  }

  /** Test/benchmark helper — resets only the counters. */
  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.networkRequests = 0;
  }

  private now(): number {
    return Date.now();
  }

  private joinInFlight<T>(key: string, flight: InFlight, signal?: AbortSignal): Promise<T> {
    if (!signal) {
      flight.durableWaiters += 1;
      return flight.promise as Promise<T>;
    }
    flight.abortableWaiters += 1;
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        flight.abortableWaiters -= 1;
        if (flight.abortableWaiters <= 0 && flight.durableWaiters <= 0) {
          // Last interested caller walked away — cancel the shared request.
          if (this.inFlight.get(key) === flight) {
            this.inFlight.delete(key);
          }
          flight.controller.abort();
        }
        reject(ABORTED_ERROR());
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      flight.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          resolve(value as T);
        },
        (error) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  private startFetch<T>(
    key: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    options: { ttlMs: number; negativeTtlMs: number; signal?: AbortSignal },
  ): Promise<T> {
    const controller = new AbortController();
    const epochAtStart = this.epoch;
    const flight: InFlight = {
      promise: Promise.resolve(),
      controller,
      epoch: epochAtStart,
      durableWaiters: 0,
      abortableWaiters: 0,
    };
    this.networkRequests += 1;
    this.inFlight.set(key, flight);

    if (options.signal) {
      flight.abortableWaiters = 1;
      const callerSignal = options.signal;
      const forwardAbort = () => {
        if (this.inFlight.get(key) !== flight) return;
        flight.abortableWaiters -= 1;
        if (flight.abortableWaiters <= 0 && flight.durableWaiters <= 0) {
          // Last interested caller walked away — cancel the shared request.
          this.inFlight.delete(key);
          controller.abort();
        }
      };
      if (callerSignal.aborted) {
        return Promise.reject(ABORTED_ERROR());
      }
      flight.promise = this.invokeFetcher(key, fetcher, controller.signal).finally(() => {
        callerSignal.removeEventListener('abort', forwardAbort);
      });
      // The caller observes ITS OWN abort immediately; the shared request
      // keeps running for any remaining waiters (AbortSignal isolation).
      const handled = flight.promise.then(
        (value) => value,
        (error) => {
          if (this.inFlight.get(key) === flight) this.inFlight.delete(key);
          if (epochAtStart !== this.epoch || controller.signal.aborted) {
            throw ABORTED_ERROR();
          }
          if (defaultIsNegativeCacheable(error)) {
            this.write(key, {
              error,
              negative: true,
              storedAt: this.now(),
              ttlMs: options.negativeTtlMs,
              epoch: this.epoch,
            });
          }
          throw error;
        },
      );
      void handled.catch(() => undefined);
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          forwardAbort();
          reject(ABORTED_ERROR());
        };
        callerSignal.addEventListener('abort', onAbort, { once: true });
        handled.then(
          (value) => {
            if (settled) return;
            settled = true;
            callerSignal.removeEventListener('abort', onAbort);
            resolve(value as T);
          },
          (error) => {
            if (settled) return;
            settled = true;
            callerSignal.removeEventListener('abort', onAbort);
            reject(error);
          },
        );
      });
    } else {
      flight.durableWaiters = 1;
      flight.promise = this.invokeFetcher(key, fetcher, controller.signal);
    }

    // Keep late rejections handled even if every caller detached.
    const handled = flight.promise.then(
      (value) => {
        if (this.inFlight.get(key) === flight) this.inFlight.delete(key);
        if (epochAtStart !== this.epoch) {
          throw ABORTED_ERROR();
        }
        if (controller.signal.aborted) {
          throw ABORTED_ERROR();
        }
        this.write(key, {
          value,
          negative: false,
          storedAt: this.now(),
          ttlMs: options.ttlMs,
          epoch: this.epoch,
        });
        return value;
      },
      (error) => {
        if (this.inFlight.get(key) === flight) this.inFlight.delete(key);
        if (epochAtStart !== this.epoch) {
          throw ABORTED_ERROR();
        }
        // Negative caching: only non-transient 403/404 lookup failures.
        // 401 (authentication), network and server errors are NEVER cached
        // so security and connectivity problems stay visible.
        if (defaultIsNegativeCacheable(error)) {
          this.write(key, {
            error,
            negative: true,
            storedAt: this.now(),
            ttlMs: options.negativeTtlMs,
            epoch: this.epoch,
          });
        }
        throw error;
      },
    );
    // The returned promise is `handled`; also guard against unhandled
    // rejection warnings on the raw flight promise.
    flight.promise = handled;
    void handled.catch(() => undefined);
    return handled as Promise<T>;
  }

  private invokeFetcher<T>(
    key: string,
    fetcher: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
  ): Promise<T> {
    this.starting.add(key);
    try {
      return fetcher(signal);
    } finally {
      // Cleared as soon as the synchronous part returns, so unrelated
      // concurrent callers still share the one in-flight request.
      this.starting.delete(key);
    }
  }

  private write(key: string, entry: Entry): void {
    if (entry.epoch !== this.epoch) return;
    // Re-insert to refresh LRU order.
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
    this.notify(key);
  }

  private notify(key: string): void {
    const set = this.subscribers.get(key);
    if (!set) return;
    for (const subscriber of [...set]) {
      try {
        subscriber();
      } catch {
        // A broken subscriber must never break the cache.
      }
    }
  }

  private notifyAll(): void {
    const keys = new Set([...this.subscribers.keys(), ...this.entries.keys()]);
    for (const key of keys) this.notify(key);
  }
}

/** The console-wide shared cache instance. */
export const appCache = new SwrCache();
