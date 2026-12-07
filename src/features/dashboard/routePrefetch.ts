/**
 * Route chunk prefetching. Pages are lazy-loaded, so the first visit to a
 * page used to wait for its JS/CSS chunk. Prefetching on hover/focus (and
 * for Orders once the dashboard is idle) makes navigation feel instant
 * without making the initial page load any heavier. The import specifiers
 * intentionally match `App.tsx` so Vite reuses the same chunks.
 */
const loaders: Record<string, () => Promise<unknown>> = {
  '/': () => import('../overview/OverviewPage'),
  '/orders': () => import('../orders/OrdersPage'),
  '/ratings': () => import('../ratings/RatingsPage'),
  '/commission': () => import('../commission/CommissionPage'),
  '/advertisements': () => import('../advertisements/ui/AdvertisementsPage'),
  '/categories': () => import('../categories/CategoriesPage'),
  '/tables': () => import('../tables/TablesPage'),
  '/delivery-drivers': () => import('../deliveryDrivers/DeliveryDriversPage'),
  '/settings': () => import('../settings/SettingsPage'),
};

const started = new Set<string>();

export function prefetchRoute(path: string): void {
  const loader = loaders[path];
  if (!loader || started.has(path)) return;
  started.add(path);
  void loader().catch(() => {
    // A failed prefetch must never break navigation; retry next time.
    started.delete(path);
  });
}

/** Prefetch once the browser is idle (used for the most-visited page). */
export function prefetchRouteWhenIdle(path: string): void {
  const idleWindow = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  };
  if (typeof idleWindow.requestIdleCallback === 'function') {
    idleWindow.requestIdleCallback(() => prefetchRoute(path), { timeout: 3000 });
    return;
  }
  window.setTimeout(() => prefetchRoute(path), 1800);
}
