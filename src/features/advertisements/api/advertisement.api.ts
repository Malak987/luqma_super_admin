import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { uploadMultipartFile } from '../../../lib/api/upload';
import { sameUuid } from '../../../lib/uuid';
import {
  isUuid,
  requireOwnerStoreScope,
  type OwnerStoreScope,
} from '../../store/domain/ownership';
import { serializeSaveMenuItemRequest } from '../../menuItems/api/menuItem.api';
import type { MenuCategoryData } from '../../menuCategories/api/menuCategory.types';
import type { MenuItemInput } from '../../menuItems/api/menuItem.types';
import type { AdvertisementData } from '../domain/advertisement';
import type { SaveAdvertisementRequest } from './advertisement.types';

function invalidResponse(message = 'Advertisement response is invalid.'): ApiError {
  return new ApiError('invalid-response', message);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * Maps one raw advertisement DTO. Ownership is enforced: an entry naming a
 * different store than the verified Owner scope is rejected outright
 * (verified live: the backend itself answers 400 «هذا المحل ليس ملكك» for
 * foreign stores; the frontend never even sends a foreign storeId).
 */
export function mapAdvertisement(value: unknown, scope: OwnerStoreScope): AdvertisementData {
  const record = asRecord(value);
  if (!record) throw invalidResponse('Advertisement entry is malformed.');
  if (!isUuid(record.id)) throw invalidResponse('Advertisement entry is missing a valid ID.');
  if (record.storeId !== undefined && record.storeId !== null) {
    if (!isUuid(record.storeId) || !sameUuid(record.storeId, scope.storeId)) {
      throw new ApiError('ownership-unverified', 'The advertisement belongs to another restaurant.');
    }
  }
  const createdRaw = firstString(record, ['createdDateTime', 'createdAt', 'created']);
  return {
    id: record.id.trim(),
    storeId: isUuid(record.storeId) ? record.storeId.trim() : scope.storeId,
    imageUrl: firstString(record, ['imageUrl', 'image']),
    description: firstString(record, ['description', 'title', 'text']),
    menuItemId: isUuid(record.menuItemId) ? record.menuItemId.trim() : null,
    menuItemNameAr: firstString(record, ['menuItemNameAr']),
    menuItemNameEn: firstString(record, ['menuItemNameEn']),
    durationHours: firstNumber(record, ['durationHours', 'duration']) ?? 0,
    isActive: record.isActive === true,
    isApproved: parseIsApproved(record),
    createdAt:
      createdRaw && Number.isFinite(Date.parse(createdRaw))
        ? new Date(Date.parse(createdRaw)).toISOString()
        : null,
  };
}

/**
 * Approval state of an ad. Swagger publishes no response schema, so the
 * common field shapes are read defensively (`isApproved`/`approved`
 * booleans, or an `approvalStatus`/`status` marker). Ads predating the
 * approval system on the public, customer-facing list count as approved —
 * customers can only ever see approved ads there anyway.
 */
export function parseIsApproved(record: Record<string, unknown>): boolean {
  if (typeof record.isApproved === 'boolean') return record.isApproved;
  if (typeof record.approved === 'boolean') return record.approved;
  const marker = firstString(record, ['approvalStatus', 'approvalState', 'approveStatus']);
  if (marker) {
    const normalized = marker.trim().toLowerCase();
    if (['approved', 'accepted', 'approve', '1', 'true'].includes(normalized)) return true;
    if (['pending', 'waiting', 'inreview', 'in_review', '0', 'false', 'rejected'].includes(normalized)) return false;
  }
  if (typeof record.approvalStatus === 'number') return record.approvalStatus === 1;
  // No approval field at all (legacy DTOs): the ad exists, so treat it as
  // decided — visibility is governed by isActive + expiry.
  return true;
}

function requireAdId(value: unknown): string {
  if (!isUuid(value)) throw new ApiError('invalid-request', 'Advertisement ID must be a valid UUID.');
  return value.trim();
}

function buildSaveBody(scope: OwnerStoreScope, input: {
  imageUrl: string | null;
  description: string | null;
  menuItemId: string;
  durationHours: number;
  isActive: boolean;
}): SaveAdvertisementRequest {
  if (!isUuid(input.menuItemId)) {
    throw new ApiError('invalid-request', 'A menu item is required for the advertisement.');
  }
  if (!Number.isInteger(input.durationHours) || input.durationHours < 1) {
    throw new ApiError('invalid-request', 'Advertisement duration must be at least one hour.');
  }
  return {
    imageUrl: input.imageUrl,
    description: input.description,
    storeId: scope.storeId,
    menuItemId: input.menuItemId.trim(),
    durationHours: input.durationHours,
    isActive: input.isActive,
  };
}

/**
 * The Owner's advertisement list — every ad of the restaurant, pending
 * ones included.
 *
 * Fixed endpoint (2026-12-06): this used to read
 * `GET /api/Advertisement/GetAll?storeId=…`, but GetAll is the PUBLIC,
 * customer-facing feed — verified live it returns approved ads only,
 * even with a Super Admin token. An owner reading their management list
 * from GetAll silently loses every ad still waiting for approval (the
 * exact ads they just submitted). The management list must come from
 * `GetStoreAdvertisements`, which is what this delegates to now.
 */
export async function getAdvertisements(
  scope: OwnerStoreScope | null | undefined,
  signal?: AbortSignal,
): Promise<AdvertisementData[]> {
  requireOwnerStoreScope(scope);
  return getStoreAdvertisements(scope, { signal });
}

/**
 * GET /api/Advertisement/GetStoreAdvertisements?storeId={verifiedStoreId}
 * — the Owner's management list: every ad of the restaurant including the
 * ones still waiting for Super Admin approval. Ownership is enforced by
 * the backend (400 «هذا المحل ليس ملكك» for foreign stores, 403 for
 * customers — both verified live). Optionally filter by approval state.
 */
export async function getStoreAdvertisements(
  scope: OwnerStoreScope | null | undefined,
  options?: { isApproved?: boolean; signal?: AbortSignal },
): Promise<AdvertisementData[]> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const all: AdvertisementData[] = [];
  let pageNumber = 1;
  let totalPages = 1;
  do {
    const params = new URLSearchParams({
      storeId: verifiedScope.storeId,
      pageNumber: String(pageNumber),
      pageSize: '50',
    });
    if (options?.isApproved !== undefined) params.set('isApproved', String(options.isApproved));
    const response = await apiRequest<unknown>(
      `/api/Advertisement/GetStoreAdvertisements?${params.toString()}`,
      { signal: options?.signal },
    );
    if (!isApiEnvelope(response)) throw invalidResponse('Store advertisements returned an invalid envelope.');
    if (!response.isSucceeded) throw new ApiError('business', 'Store advertisements request failed.');
    const data = response.data as { items?: unknown[]; totalPages?: unknown } | unknown[] | null;
    const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : null;
    if (!items) throw invalidResponse('Store advertisements data is not a list.');
    all.push(...items.map((item) => mapAdvertisement(item, verifiedScope)));
    totalPages = !Array.isArray(data) && typeof data?.totalPages === 'number' ? data.totalPages : 1;
    pageNumber += 1;
  } while (pageNumber <= totalPages && pageNumber <= 20);
  return all;
}

/**
 * POST /api/Advertisement/Create — the ad is created PENDING Super Admin
 * approval (backend default; the request body has no approval field, and
 * `PUT /api/Advertisement/Approve/{id}` is admin-only: 403 for Owners).
 * It reaches customers only after approval.
 */
export async function createAdvertisement(
  scope: OwnerStoreScope | null | undefined,
  input: {
    imageUrl: string | null;
    description: string | null;
    menuItemId: string;
    durationHours: number;
    isActive: boolean;
  },
  signal?: AbortSignal,
): Promise<AdvertisementData> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const response = await apiRequest<unknown>('/api/Advertisement/Create', {
    method: 'POST',
    body: buildSaveBody(verifiedScope, input),
    signal,
  });
  if (!isApiEnvelope(response)) throw invalidResponse('Advertisement Create returned an invalid envelope.');
  if (!response.isSucceeded) throw new ApiError('business', 'Advertisement Create failed.');
  return mapAdvertisement(response.data, verifiedScope);
}

/** PUT /api/Advertisement/Update/{id} — full Save body; used for activate/deactivate. */
export async function updateAdvertisement(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  input: {
    imageUrl: string | null;
    description: string | null;
    menuItemId: string;
    durationHours: number;
    isActive: boolean;
  },
  signal?: AbortSignal,
): Promise<AdvertisementData> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const verifiedId = requireAdId(id);
  if (!input.menuItemId) throw new ApiError('invalid-request', 'Advertisement has no linked menu item.');
  const response = await apiRequest<unknown>(`/api/Advertisement/Update/${verifiedId}`, {
    method: 'PUT',
    body: buildSaveBody(verifiedScope, { ...input, menuItemId: input.menuItemId }),
    signal,
  });
  if (!isApiEnvelope(response)) throw invalidResponse('Advertisement Update returned an invalid envelope.');
  if (!response.isSucceeded) throw new ApiError('business', 'Advertisement Update failed.');
  return mapAdvertisement(response.data, verifiedScope);
}

/** DELETE /api/Advertisement/Delete/{id}. */
export async function deleteAdvertisement(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  signal?: AbortSignal,
): Promise<void> {
  requireOwnerStoreScope(scope);
  const verifiedId = requireAdId(id);
  const response = await apiRequest<unknown>(`/api/Advertisement/Delete/${verifiedId}`, {
    method: 'DELETE',
    signal,
  });
  if (isApiEnvelope(response) && !response.isSucceeded) {
    throw new ApiError('business', 'Advertisement Delete failed.');
  }
}

/** POST /api/Advertisement/UploadImage (multipart `File`) → stored image path. */
export async function uploadAdvertisementImage(
  scope: OwnerStoreScope | null | undefined,
  file: File,
  signal?: AbortSignal,
): Promise<string> {
  requireOwnerStoreScope(scope);
  const path = await uploadMultipartFile('/api/Advertisement/UploadImage', file, signal);
  if (!path) throw invalidResponse('UploadImage did not return an image path.');
  return path;
}

/**
 * Creates the promo menu item for an offer and returns its ID.
 * Uses the verified `POST /api/MenuItem/Create` (ownership enforced by the
 * backend); the item is created inactive — activation is the explicit next
 * step of the publish flow, exactly as the Owner asked.
 */
export async function createPromoMenuItem(
  scope: OwnerStoreScope | null | undefined,
  category: Pick<MenuCategoryData, 'id' | 'storeId'>,
  input: MenuItemInput,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const body = serializeSaveMenuItemRequest(verifiedScope, category, input);
  const response = await apiRequest<unknown>('/api/MenuItem/Create', {
    method: 'POST',
    body,
    signal,
  });
  if (!isApiEnvelope(response)) throw invalidResponse('MenuItem Create returned an invalid envelope.');
  if (!response.isSucceeded) throw new ApiError('business', 'MenuItem Create failed.');
  const data = asRecord(response.data);
  if (!data || !isUuid(data.id)) throw invalidResponse('MenuItem Create did not return the new item ID.');
  return { id: data.id.trim() };
}

/**
 * PUT /api/MenuItem/SetActive/{id} with `{ isActive }`.
 * Verified live (2026-12-03): the Owner can toggle their own store's items
 * (200), so the publish/expiry flow uses it directly for promo items.
 */
export async function setPromoItemActive(
  scope: OwnerStoreScope | null | undefined,
  itemId: string,
  isActive: boolean,
  signal?: AbortSignal,
): Promise<void> {
  requireOwnerStoreScope(scope);
  if (!isUuid(itemId)) throw new ApiError('invalid-request', 'Menu item ID must be a valid UUID.');
  const response = await apiRequest<unknown>(`/api/MenuItem/SetActive/${itemId.trim()}`, {
    method: 'PUT',
    body: { isActive },
    signal,
  });
  if (isApiEnvelope(response) && !response.isSucceeded) {
    throw new ApiError('business', 'MenuItem SetActive failed.');
  }
}
