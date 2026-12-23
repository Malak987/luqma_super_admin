// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SwrCache } from '../lib/cache/swrCache';
import { useSwrQuery, type UseSwrQueryResult } from '../lib/cache/useSwrQuery';
import { ApiError } from '../lib/api/errors';

/**
 * Regression tests for the users-page archive/confirm blanking bug:
 * mutation invalidation deleted the cached list, then the page's local
 * patch fabricated `(current ?? [])` and wrote an EMPTY list back as a
 * fresh entry — every customer disappeared for the whole 5-minute TTL.
 * The patch must now no-op on a null current value, and a failed
 * background refetch must never blank a populated list.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'admin.users:all';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latest: UseSwrQueryResult<string[]> | null = null;

function Probe({
  cache,
  fetcher,
}: {
  cache: SwrCache;
  fetcher: (signal: AbortSignal) => Promise<string[]>;
}) {
  const query = useSwrQuery<string[]>(KEY, fetcher, { cache, ttlMs: 60_000 });
  latest = query;
  return <div>{query.data ? query.data.join(',') : 'null'}</div>;
}

function mount(cache: SwrCache, fetcher: (signal: AbortSignal) => Promise<string[]>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<Probe cache={cache} fetcher={fetcher} />);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  latest = null;
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

describe('useSwrQuery — invalidation + local patch race (archive regression)', () => {
  it('a null patch after invalidation writes nothing and keeps showing the previous list until the refetch lands', async () => {
    const cache = new SwrCache({ defaultTtlMs: 60_000 });
    const refetches: Deferred<string[]>[] = [];
    let calls = 0;
    const fetcher = vi.fn((_signal: AbortSignal): Promise<string[]> => {
      calls += 1;
      if (calls === 1) return Promise.resolve(['a', 'b']);
      const pending = deferred<string[]>();
      refetches.push(pending);
      return pending.promise;
    });

    mount(cache, fetcher);
    await flush();
    expect(container!.textContent).toBe('a,b');
    expect(latest!.data).toEqual(['a', 'b']);

    // The mutation invalidates the key (inside the API function): the
    // entry is deleted and a background refetch starts.
    act(() => {
      cache.invalidate(KEY);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cache.snapshot(KEY)).toBeNull();

    // The page then tries its optimistic local patch — with the fixed
    // guard it receives `null` and must NOT fabricate an empty list.
    act(() => {
      latest!.mutate((current) => (current === null ? current : current.map((x) => x.toUpperCase())));
    });
    // Nothing was written back: no fabricated fresh `[]` entry…
    expect(cache.snapshot(KEY)).toBeNull();
    // …and the previous list is still on screen while refetching.
    expect(container!.textContent).toBe('a,b');

    // The refetch lands and becomes authoritative.
    await act(async () => {
      refetches[0].resolve(['a', 'b', 'c']);
    });
    await flush();
    expect(container!.textContent).toBe('a,b,c');
    expect(latest!.data).toEqual(['a', 'b', 'c']);
  });

  it('a failed background refetch keeps the previously displayed data (never blanks the list)', async () => {
    const cache = new SwrCache({ defaultTtlMs: 60_000 });
    const refetches: Deferred<string[]>[] = [];
    let calls = 0;
    const fetcher = vi.fn((_signal: AbortSignal): Promise<string[]> => {
      calls += 1;
      if (calls === 1) return Promise.resolve(['a', 'b']);
      const pending = deferred<string[]>();
      refetches.push(pending);
      return pending.promise;
    });

    mount(cache, fetcher);
    await flush();
    expect(container!.textContent).toBe('a,b');

    act(() => {
      cache.invalidate(KEY);
    });
    await act(async () => {
      refetches[0].reject(new ApiError('network', 'offline'));
    });
    await flush();

    // Error is surfaced, but the populated list stays on screen.
    expect(latest!.error).toBeTruthy();
    expect(latest!.data).toEqual(['a', 'b']);
    expect(container!.textContent).toBe('a,b');
  });

  it('a non-null patch still writes through to the cache', async () => {
    const cache = new SwrCache({ defaultTtlMs: 60_000 });
    const fetcher = vi.fn((_signal: AbortSignal): Promise<string[]> =>
      Promise.resolve(['a', 'b']),
    );

    mount(cache, fetcher);
    await flush();
    expect(container!.textContent).toBe('a,b');

    act(() => {
      latest!.mutate((current) =>
        current === null ? current : current.map((x) => x.toUpperCase()),
      );
    });
    expect(container!.textContent).toBe('A,B');
    expect(cache.snapshot<string[]>(KEY)?.value).toEqual(['A', 'B']);
  });
});
