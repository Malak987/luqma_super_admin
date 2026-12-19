/**
 * Cache TTL policies for the Super Admin console (frontend-only).
 *
 * Values follow the platform performance plan:
 * - Home dashboard sources: 5 minutes
 * - Restaurants: 10 minutes
 * - Customers / users: 5 minutes
 * - Products (menu items): 10 minutes
 * - Categories: 15 minutes
 * - Delivery drivers / tables: 10 minutes
 * - Restaurant information: 15 minutes
 * - Advertisements & offers: 5 minutes
 * - Historical orders: 5 minutes
 * - Platform settings (profile, commission rate): 15 minutes
 * - Financial reports (commission ledgers): on demand (short TTL + explicit
 *   refresh buttons — never background-polled)
 * - Active orders: NOT cached here — dedicated centralized monitoring
 *   (order watcher / reconciliation)
 * - Customer approval eligibility: NOT cached here — dedicated lightweight
 *   monitoring (customer watcher)
 */

export const TTL = {
  /** Home dashboard composite sources. */
  overview: 5 * 60_000,
  stores: 10 * 60_000,
  users: 5 * 60_000,
  products: 10 * 60_000,
  categories: 15 * 60_000,
  drivers: 10 * 60_000,
  restaurantInfo: 15 * 60_000,
  advertisements: 5 * 60_000,
  offers: 5 * 60_000,
  historicalOrders: 5 * 60_000,
  platformSettings: 15 * 60_000,
  /** Financial report views are on-demand: short window, manual refresh. */
  financialReports: 60_000,
} as const;

/** Deterministic cache keys — prefix `x.y` invalidates `x.y:*`. */
export const cacheKeys = {
  stores: (filter: string) => `admin.stores:${filter}`,
  users: () => 'admin.users:all',
  recentOrders: (max: number) => `admin.orders.recent:${max}`,
  adsFeed: () => 'admin.ads:feed',
  adsQueue: () => 'admin.ads:queue',
  commissionSummary: () => 'admin.commission:summary',
  commissionCollections: () => 'admin.commission:collections',
  commissionRate: () => 'admin.commission:rate',
  offers: (filter: string) => `admin.offers:${filter}`,
  mainCategories: () => 'admin.catalog:main-categories',
  cuisines: () => 'admin.catalog:cuisines',
  profile: () => 'admin.profile:me',
  storeResource: (storeId: string, kind: string) => `admin.store-resource:${kind}:${storeId}`,
} as const;

/** TTL lookup by key prefix — longest matching policy wins. */
export function ttlForKey(key: string): number {
  const policies: Array<[string, number]> = [
    ['admin.stores', TTL.stores],
    ['admin.users', TTL.users],
    ['admin.orders.recent', TTL.historicalOrders],
    ['admin.ads', TTL.advertisements],
    ['admin.offers', TTL.offers],
    ['admin.commission:summary', TTL.financialReports],
    ['admin.commission:collections', TTL.financialReports],
    ['admin.commission:rate', TTL.platformSettings],
    ['admin.catalog', TTL.categories],
    ['admin.store-resource', TTL.drivers],
    ['admin.profile', TTL.platformSettings],
  ];
  let best = TTL.overview;
  let bestLength = -1;
  for (const [prefix, ttl] of policies) {
    if (key.startsWith(prefix) && prefix.length > bestLength) {
      best = ttl;
      bestLength = prefix.length;
    }
  }
  return best;
}
