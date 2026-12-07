import type * as MapLibreGL from 'maplibre-gl';

export interface MapLibreWorkerConfigurable {
  setWorkerUrl?: (url: string) => void;
  getWorkerUrl?: () => string;
}

/**
 * Resolves a worker asset URL to a clean string suitable for MapLibre's
 * `setWorkerUrl`. In Vite dev this points to `/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs`
 * and in production builds to `/assets/maplibre-gl-worker-<hash>.mjs`.
 */
export function resolveMapLibreWorkerUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Registers the Vite-resolved MapLibre Web Worker URL before any `Map` instance
 * spawns its worker pool. Without this, MapLibre GL JS v6 computes
 * `new URL('./maplibre-gl-worker.mjs', import.meta.url)` dynamically, which
 * fails under Vite dev (504 Outdated Optimize Dep under `/node_modules/.vite/deps/`)
 * and is omitted from Vite production builds (404 under `/assets/`), leaving
 * vector tile decoding dead and the map canvas blank.
 */
export function configureMapLibreWorker(
  maplibregl: MapLibreWorkerConfigurable,
  rawWorkerUrl: unknown,
): string | null {
  const workerUrl = resolveMapLibreWorkerUrl(rawWorkerUrl);
  if (workerUrl && typeof maplibregl.setWorkerUrl === 'function') {
    maplibregl.setWorkerUrl(workerUrl);
    return workerUrl;
  }
  return null;
}

/**
 * Lazily loads MapLibre GL JS, its stylesheet, and its standalone ES module
 * worker asset, then configures `setWorkerUrl` before returning the library.
 */
export async function loadMapLibre(): Promise<typeof MapLibreGL> {
  const [maplibregl, workerUrlModule] = await Promise.all([
    import('maplibre-gl'),
    import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
    import('maplibre-gl/dist/maplibre-gl.css'),
  ]);

  configureMapLibreWorker(maplibregl, workerUrlModule.default);
  return maplibregl;
}
