import { appCache } from '../../../lib/cache/swrCache';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import {
  getAllAdvertisements,
  getAllStores,
  getRecentPlatformOrders,
  getStoreAdvertisementsAdmin,
  getStoresCommissionSummary,
  getAllUsers,
} from './admin.api';
import {
  adDisplayStatus,
  mergeAdvertisements,
  type AdminAd,
  type AdminStore,
  type AdminUser,
  type CommissionStoreSummary,
  type PlatformOrder,
} from '../domain/admin';

/**
 * Cached query layer for the Super Admin console. Every page reads through
 * these keys so data is shared across views, deduplicated in flight,
 * revalidated only when stale (SWR) and invalidated immediately after
 * successful mutations (see admin.api.ts).
 *
 * Request-cost notes (documented in docs/super-admin-performance-automation-report.md):
 * - The pending-ads queue needs one request PER STORE on a cold cache
 *   because the API exposes no platform-wide pending-ads endpoint; the
 *   result is then shared by the overview, sidebar badge and ads page for
 *   the full TTL (bounded concurrency, no duplicate N+1 fan-outs).
 * - The recent-orders sample is bounded (≤10 pages of 100) and cached for
 *   the historical-orders TTL; active orders are NOT loaded here — they
 *   come from the centralized watcher.
 */

/** Runs an async mapper over items with a bounded concurrency. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index]);
    }
  });
  await Promise.all(lanes);
  return results;
}

export const adminQueries = {
  stores(filter: string = 'all'): Promise<{ items: AdminStore[]; total: number | null }> {
    return appCache.revalidate(
      cacheKeys.stores(filter),
      async () => getAllStores({ pageSize: 100 }),
      { ttlMs: TTL.stores },
    );
  },

  users(): Promise<AdminUser[]> {
    return appCache.revalidate(cacheKeys.users(), () => getAllUsers(), { ttlMs: TTL.users });
  },

  recentOrders(maxOrders: number): Promise<PlatformOrder[]> {
    return appCache.revalidate(
      cacheKeys.recentOrders(maxOrders),
      () => getRecentPlatformOrders(maxOrders),
      { ttlMs: TTL.historicalOrders },
    );
  },

  adsFeed(): Promise<{ items: AdminAd[]; total: number | null }> {
    return appCache.revalidate(
      cacheKeys.adsFeed(),
      () => getAllAdvertisements({ pageSize: 100 }),
      { ttlMs: TTL.advertisements },
    );
  },

  commissionSummary(): Promise<CommissionStoreSummary[]> {
    return appCache.revalidate(cacheKeys.commissionSummary(), () => getStoresCommissionSummary(), {
      ttlMs: TTL.financialReports,
    });
  },
};

export interface PendingAdsResult {
  /** Every ad on the platform incl. owner submissions awaiting approval. */
  ads: AdminAd[];
  pendingCount: number;
  /** Stores used for locale-aware display names by each view. */
  stores: AdminStore[];
}

/**
 * The merged advertisement approval queue: public feed + every store's
 * pending list (GetAll hides pending ads — verified live). One cache entry
 * shared by the overview, sidebar badge and ads review page.
 */
export async function getPendingAdsQueue(): Promise<PendingAdsResult> {
  return appCache.revalidate(
    cacheKeys.adsQueue(),
    async () => {
      // Share the cached stores/ads-feed queries with the overview and ads
      // review page instead of issuing duplicate cold requests.
      const storesPage = await adminQueries.stores();
      const [feed, pendingLists] = await Promise.all([
        adminQueries.adsFeed().catch(() => ({
          items: [] as AdminAd[],
          total: null,
        })),
        mapWithConcurrency(storesPage.items, 6, (store) =>
          getStoreAdvertisementsAdmin(store.id, false).catch(() => [] as AdminAd[]),
        ),
      ]);
      const ads = mergeAdvertisements(feed.items, pendingLists.flat());
      return {
        ads,
        pendingCount: ads.filter((ad) => adDisplayStatus(ad) === 'pending').length,
        stores: storesPage.items,
      };
    },
    { ttlMs: TTL.advertisements },
  );
}
