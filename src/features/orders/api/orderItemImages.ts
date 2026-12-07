import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { resolveAssetUrl } from '../../../lib/api/media';
import { isUuid, requireOwnerStoreScope, type OwnerStoreScope } from '../../store/domain/ownership';

interface CachedMap {
  storeId: string;
  expiresAt: number;
  map: Map<string, string>;
}

let cache: CachedMap | null = null;
const CACHE_TTL_MS = 5 * 60_000;

/**
 * The Order DTO carries `menuItemId` but no photo, so item photos for the
 * cashier view are resolved from the restaurant's own menu:
 * `GET /api/MenuItem/GetAll?storeId={verifiedStoreId}` — strictly the
 * Owner's store (the backend also enforces ownership). Cached 5 minutes.
 */
export async function getMenuItemImageMap(
  scope: OwnerStoreScope | null | undefined,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const verifiedScope = requireOwnerStoreScope(scope);
  if (cache && cache.storeId === verifiedScope.storeId && cache.expiresAt > Date.now()) {
    return cache.map;
  }

  const map = new Map<string, string>();
  let pageNumber = 1;
  let totalPages = 1;
  do {
    const params = new URLSearchParams({
      storeId: verifiedScope.storeId,
      pageNumber: String(pageNumber),
      pageSize: '100',
    });
    const response = await apiRequest<unknown>(`/api/MenuItem/GetAll?${params.toString()}`, { signal });
    if (!isApiEnvelope(response) || !response.isSucceeded) break;
    const data = response.data as { items?: unknown[]; totalPages?: unknown } | unknown[] | null;
    const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const record = raw as Record<string, unknown>;
      if (!isUuid(record.id) || typeof record.imageUrl !== 'string') continue;
      const resolved = resolveAssetUrl(record.imageUrl.trim());
      if (resolved) map.set(record.id.trim().toLowerCase(), resolved);
    }
    totalPages =
      !Array.isArray(data) && typeof data?.totalPages === 'number' ? data.totalPages : pageNumber;
    pageNumber += 1;
  } while (pageNumber <= totalPages && pageNumber <= 10);

  cache = { storeId: verifiedScope.storeId, expiresAt: Date.now() + CACHE_TTL_MS, map };
  return map;
}

/** Test hook: forget the cached image map. */
export function clearMenuItemImageCache(): void {
  cache = null;
}
