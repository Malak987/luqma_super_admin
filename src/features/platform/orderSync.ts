import type { PlatformOrder } from '../admin/domain/admin';

/**
 * Adaptive order pagination for platform-wide order synchronization.
 *
 * Design rules (order reliability > request reduction):
 * - Initial page size is 20 where the API supports it.
 * - Pages are fetched ONLY when required: a full first page that no longer
 *   overlaps the known order set means unseen orders may exist below —
 *   only then does the sync walk additional pages.
 * - Deduplication is by stable order id, never by position.
 * - Server ordering is validated at runtime (newest-first, equal
 *   timestamps allowed); a violation stops the sync instead of trusting a
 *   broken page.
 * - After any multi-page walk the first page is re-checked so orders
 *   inserted during pagination are picked up.
 * - `complete` is true only when an overlap boundary with the known set or
 *   the true end of data was reached with no warnings. Callers must NOT
 *   advance synchronization checkpoints after an incomplete sync.
 * - The walk is bounded (`maxPages`) so a huge result set can never turn
 *   into an unbounded historical download; hitting the bound degrades
 *   visibly instead of silently dropping orders.
 */

export type SyncWarningKind =
  | 'ordering-violation'
  | 'page-failure'
  | 'recheck-failure'
  | 'max-pages';

export interface SyncWarning {
  kind: SyncWarningKind;
  detail: string;
  pageNumber?: number;
}

export interface SyncPage {
  orders: PlatformOrder[];
  totalCount: number | null;
}

export type SyncFetchPage = (pageNumber: number, pageSize: number) => Promise<SyncPage>;

export interface AdaptiveSyncOptions {
  /** Ids already known to the watcher — overlap with these ends the walk. */
  knownIds: ReadonlySet<string>;
  fetchPage: SyncFetchPage;
  /** Initial page size (spec: 20 where supported). */
  pageSize?: number;
  /** Hard bound on pages per sync (default 120 ≈ 2,400 orders). */
  maxPages?: number;
  /**
   * Baseline mode: nothing is known yet, so page 1 seeds the checkpoint and
   * no pagination happens (never downloads history on first contact).
   */
  baseline?: boolean;
}

export interface AdaptiveSyncResult {
  /** Orders whose ids were not in `knownIds` (deduped, server order). */
  newOrders: PlatformOrder[];
  /** Every unique order collected during this sync (server order). */
  orders: PlatformOrder[];
  pagesFetched: number;
  complete: boolean;
  warnings: SyncWarning[];
}

function createdAtMs(order: PlatformOrder): number | null {
  if (!order.createdAt) return null;
  const parsed = Date.parse(order.createdAt);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Validates newest-first ordering inside a page and across a page boundary.
 * Equal timestamps are legitimate (identical server timestamps) and are not
 * violations. Returns a description of the first violation, or null.
 */
export function findOrderingViolation(
  page: readonly PlatformOrder[],
  previousLast?: PlatformOrder | null,
): string | null {
  let previous = previousLast ?? null;
  for (const order of page) {
    if (previous) {
      const previousAt = createdAtMs(previous);
      const currentAt = createdAtMs(order);
      if (previousAt !== null && currentAt !== null && currentAt > previousAt) {
        return `order ${order.id} (${order.createdAt}) is newer than previous ${previous.id} (${previous.createdAt})`;
      }
    }
    previous = order;
  }
  return null;
}

interface PageMerge {
  addedNew: PlatformOrder[];
  boundaryHit: boolean;
}

function mergePage(
  page: readonly PlatformOrder[],
  knownIds: ReadonlySet<string>,
  seen: Set<string>,
  collected: PlatformOrder[],
): PageMerge {
  const addedNew: PlatformOrder[] = [];
  let boundaryHit = false;
  for (const order of page) {
    if (knownIds.has(order.id)) boundaryHit = true;
    if (seen.has(order.id)) continue; // duplicate response row
    seen.add(order.id);
    collected.push(order);
    if (!knownIds.has(order.id)) addedNew.push(order);
  }
  return { addedNew, boundaryHit };
}

/**
 * Runs one adaptive synchronization pass. Pure with respect to the caller's
 * checkpoint: it reports `complete` and it is the caller's job to advance
 * checkpoints only then.
 */
export async function syncRecentOrders(options: AdaptiveSyncOptions): Promise<AdaptiveSyncResult> {
  const pageSize = options.pageSize ?? 20;
  const maxPages = Math.max(1, options.maxPages ?? 120);
  const { fetchPage, knownIds } = options;

  const warnings: SyncWarning[] = [];
  const collected: PlatformOrder[] = [];
  const seen = new Set<string>();
  let pagesFetched = 0;
  let boundaryHit = false;
  let endOfData = false;
  let firstPageRaw: PlatformOrder[] = [];

  const readPage = async (pageNumber: number): Promise<SyncPage | null> => {
    try {
      const page = await fetchPage(pageNumber, pageSize);
      pagesFetched += 1;
      return page;
    } catch (error) {
      warnings.push({
        kind: 'page-failure',
        detail: error instanceof Error ? error.message : 'page fetch failed',
        pageNumber,
      });
      return null;
    }
  };

  // ---- Page 1 ----------------------------------------------------------
  const first = await readPage(1);
  if (!first) {
    return { newOrders: [], orders: [], pagesFetched, complete: false, warnings };
  }
  firstPageRaw = first.orders;
  const firstViolation = findOrderingViolation(firstPageRaw);
  if (firstViolation) {
    warnings.push({ kind: 'ordering-violation', detail: firstViolation, pageNumber: 1 });
    return { newOrders: [], orders: [], pagesFetched, complete: false, warnings };
  }
  const firstMerge = mergePage(firstPageRaw, knownIds, seen, collected);
  boundaryHit = firstMerge.boundaryHit;

  if (firstPageRaw.length < pageSize) endOfData = true;
  if (first.totalCount !== null && collected.length >= first.totalCount) endOfData = true;

  if (options.baseline) {
    // First contact: seed from page 1 only — never walk history.
    return {
      newOrders: firstMerge.addedNew,
      orders: [...collected],
      pagesFetched,
      complete: true,
      warnings,
    };
  }

  // ---- Adaptive walk ----------------------------------------------------
  let pageNumber = 1;
  while (!boundaryHit && !endOfData && pageNumber < maxPages) {
    pageNumber += 1;
    const previousLast = collected.length > 0 ? collected[collected.length - 1] : null;
    const page = await readPage(pageNumber);
    if (!page) break; // page-failure warning already recorded
    if (page.orders.length === 0) {
      endOfData = true;
      break;
    }
    const violation = findOrderingViolation(page.orders, previousLast);
    if (violation) {
      warnings.push({ kind: 'ordering-violation', detail: violation, pageNumber });
      break;
    }
    const merge = mergePage(page.orders, knownIds, seen, collected);
    if (merge.boundaryHit) boundaryHit = true;
    if (page.orders.length < pageSize) endOfData = true;
    else if (page.totalCount !== null && collected.length >= page.totalCount) endOfData = true;
  }

  if (!boundaryHit && !endOfData && pageNumber >= maxPages) {
    warnings.push({
      kind: 'max-pages',
      detail: `stopped after ${pagesFetched} pages without an overlap boundary`,
    });
  }

  // ---- Recheck page 1 (orders may have been inserted during the walk) ---
  if (pageNumber > 1) {
    const recheck = await readPage(1);
    if (!recheck) {
      // recheck-failure warning recorded by readPage
      warnings.push({ kind: 'recheck-failure', detail: 'first page could not be rechecked' });
    } else {
      const violation = findOrderingViolation(recheck.orders);
      if (violation) {
        warnings.push({ kind: 'ordering-violation', detail: violation, pageNumber: 1 });
      } else {
        mergePage(recheck.orders, knownIds, seen, collected);
        // A recheck that reveals MORE unknown orders than the walk covered
        // means the first page moved on — the sync is not trustworthy.
        if (recheck.orders.length >= pageSize && !boundaryHit && !endOfData) {
          warnings.push({
            kind: 'recheck-failure',
            detail: 'first page still has no overlap after the walk',
          });
        }
      }
    }
  }

  // Checkpoints may advance only when nothing went wrong AND either the
  // known-set boundary or the true end of data was reached.
  const complete = warnings.length === 0 && (boundaryHit || endOfData);

  return {
    newOrders: collected.filter((order) => !knownIds.has(order.id)),
    orders: collected,
    pagesFetched,
    complete,
    warnings,
  };
}
