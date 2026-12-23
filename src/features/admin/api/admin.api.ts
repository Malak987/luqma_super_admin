import { apiRequest } from '../../../lib/api/client';
import { appCache } from '../../../lib/cache/swrCache';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { isUuid } from '../../../lib/uuid';
import { uploadMultipartFile } from '../../../lib/api/upload';
import { orderStatusToInt, parseOrderStatus } from '../../orders/domain/orderStatus';
import {
  parseAdminAd,
  parsePlatformOffer,
  parseAdminStore,
  parseAdminUser,
  parseCatalogEntry,
  parseCommissionCollection,
  parseCommissionStoreSummary,
  parseNamedEntry,
  parsePaged,
  parsePlatformOrder,
  parseStoreRatings,
  type AdminAd,
  type AdminStore,
  type PlatformOffer,
  type AdminUser,
  type CatalogEntry,
  type CommissionCollection,
  type CommissionStoreSummary,
  type NamedEntry,
  type Paged,
  type PlatformOrder,
  type StoreRatings,
} from '../domain/admin';

/**
 * Super Admin API surface. Every endpoint here is platform-scoped and is
 * restricted by the backend to `Admin,SuperAdmin` (live-verified for the
 * Owner role: 403). The console never fabricates results — a failed
 * envelope or HTTP error surfaces as an ApiError to the page.
 */

async function requestData<T>(path: string, options: Parameters<typeof apiRequest>[1] = {}): Promise<T> {
  const response = await apiRequest<unknown>(path, options);
  if (isApiEnvelope(response)) {
    if (!response.isSucceeded) {
      throw new ApiError('business', `Request to ${path} failed.`);
    }
    return response.data as T;
  }
  return response as T;
}

async function mutate(path: string, options: Parameters<typeof apiRequest>[1] = {}): Promise<void> {
  const response = await apiRequest<unknown>(path, options);
  if (isApiEnvelope(response) && !response.isSucceeded) {
    throw new ApiError('business', `Request to ${path} failed.`);
  }
}

function pageQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

/* ------------------------------- Stores ------------------------------- */

export async function getAllStores(params: { isActive?: boolean; pageNumber?: number; pageSize?: number } = {}): Promise<Paged<AdminStore>> {
  const data = await requestData<unknown>(`/api/Store/GetAll${pageQuery({ isActive: params.isActive, pageNumber: params.pageNumber ?? 1, pageSize: params.pageSize ?? 100 })}`);
  return parsePaged(data, parseAdminStore);
}

export async function getStoreByIdAdmin(id: string): Promise<AdminStore> {
  const data = await requestData<unknown>(`/api/Store/GetById/${encodeURIComponent(id)}`);
  const parsed = parseAdminStore((data ?? {}) as Record<string, unknown>);
  if (!parsed) throw new ApiError('invalid-response', 'Store payload is missing an id.');
  return parsed;
}

export interface SaveStorePayload {
  nameAr: string;
  nameEn: string;
  phoneNumber: string;
  address: string;
  descriptionAr: string;
  descriptionEn: string;
  mainCategoryId: string | null;
  ownerEmail?: string;
  ownerPassword?: string;
  deliveryFee: number;
  deliveryTimeMinutes: number;
  iconUrl?: string | null;
  openTime?: string | null;
  closeTime?: string | null;
  priceLevel?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  cuisineIds?: string[];
  isActive?: boolean;
  imageUrls?: string[];
}

export async function createStore(payload: SaveStorePayload): Promise<void> {
  await mutate('/api/Store/Create', { method: 'POST', body: payload });
  appCache.invalidate('admin.stores');
}

export interface UpdateStorePayload extends Partial<SaveStorePayload> {
  /** Re-link the restaurant to an existing owner account (advanced). */
  ownerId?: string | null;
}

/**
 * PUT /api/Store/Update/{id} — the official request contract includes
 * `ownerId`, `ownerEmail` and `ownerPassword`: sending them re-links the
 * restaurant's Owner-dashboard login (live-verified: after an update only
 * the new email+password can sign in, with the same storeId). Empty owner
 * fields are omitted so a plain data edit never touches the account.
 */
export async function updateStore(id: string, payload: UpdateStorePayload): Promise<void> {
  const body: Record<string, unknown> = { ...payload };
  for (const key of ['ownerEmail', 'ownerPassword', 'ownerId'] as const) {
    const value = body[key];
    if (typeof value !== 'string' || value.trim() === '') {
      delete body[key];
    } else {
      body[key] = value.trim();
    }
  }
  await mutate(`/api/Store/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
  appCache.invalidate('admin.stores');
}

export async function setStoreActive(id: string, isActive: boolean): Promise<void> {
  await mutate(`/api/Store/SetActive/${encodeURIComponent(id)}`, { method: 'PUT', body: { isActive } });
  appCache.invalidate('admin.stores');
}

export async function uploadStoreIcon(file: File): Promise<string | undefined> {
  return uploadMultipartFile('/api/Store/UploadIcon', file);
}

export async function getStoreRatingsAdmin(id: string): Promise<StoreRatings> {
  const data = await requestData<unknown>(`/api/Store/Ratings/${encodeURIComponent(id)}`);
  return parseStoreRatings(data);
}

/* ------------------------- Per-store resources ------------------------ */

export type StoreResourceKind = 'menu-items' | 'drivers' | 'tables' | 'menu-categories';

const RESOURCE_PATH: Record<StoreResourceKind, { list: string; setActive: string }> = {
  'menu-items': { list: '/api/MenuItem/GetAll', setActive: '/api/MenuItem/SetActive' },
  drivers: { list: '/api/DeliveryDriver/GetAll', setActive: '/api/DeliveryDriver/SetActive' },
  tables: { list: '/api/Tables/GetAll', setActive: '/api/Tables/SetActive' },
  'menu-categories': { list: '/api/MenuCategory/GetAll', setActive: '/api/MenuCategory/SetActive' },
};

/* --------------------- Per-store creation endpoints -------------------- */

export async function createMenuItem(body: {
  menuCategoryId: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  price: number;
  compareAtPrice: number | null;
  imageUrl: string | null;
  isActive: boolean;
}): Promise<void> {
  await mutate('/api/MenuItem/Create', { method: 'POST', body: { ...body, isSoldByWeight: false } });
}

export async function updateMenuItem(
  id: string,
  body: Parameters<typeof createMenuItem>[0],
): Promise<void> {
  await mutate(`/api/MenuItem/Update/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { ...body, isSoldByWeight: false },
  });
}

export async function uploadMenuItemIcon(file: File): Promise<string | undefined> {
  return uploadMultipartFile('/api/MenuItem/UploadIcon', file);
}

/** GET /api/MenuItem/GetByCategory/{menuCategoryId} — menu tab category filter. */
export async function getMenuItemsByCategory(menuCategoryId: string): Promise<NamedEntry[]> {
  const data = await requestData<unknown>(
    `/api/MenuItem/GetByCategory/${encodeURIComponent(menuCategoryId)}`,
  );
  return parsePaged(data, parseNamedEntry).items;
}

export async function createMenuCategory(body: {
  storeId: string;
  nameAr: string;
  nameEn: string;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
}): Promise<void> {
  await mutate('/api/MenuCategory/Create', { method: 'POST', body });
}

export async function updateMenuCategory(
  id: string,
  body: Parameters<typeof createMenuCategory>[0],
): Promise<void> {
  await mutate(`/api/MenuCategory/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
}

export async function uploadMenuCategoryIcon(file: File): Promise<string | undefined> {
  return uploadMultipartFile('/api/MenuCategory/UploadIcon', file);
}

export async function createDeliveryDriver(body: {
  storeId: string;
  name: string;
  phoneNumber: string;
  motorcycleNumber: string;
}): Promise<void> {
  await mutate('/api/DeliveryDriver/Create', { method: 'POST', body });
}

export async function updateDeliveryDriver(
  id: string,
  body: { name: string; phoneNumber: string; motorcycleNumber: string },
): Promise<void> {
  await mutate(`/api/DeliveryDriver/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
}

export async function createTable(body: {
  storeId: string;
  name: string;
  capacity: number;
}): Promise<void> {
  await mutate('/api/Tables/Create', { method: 'POST', body });
}

export async function updateTable(
  id: string,
  body: { name: string; capacity: number },
): Promise<void> {
  await mutate(`/api/Tables/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
}

export async function getStoreResource(storeId: string, kind: StoreResourceKind): Promise<NamedEntry[]> {
  const data = await requestData<unknown>(`${RESOURCE_PATH[kind].list}${pageQuery({ storeId, pageNumber: 1, pageSize: 100 })}`);
  return parsePaged(data, parseNamedEntry).items;
}

export async function setStoreResourceActive(kind: StoreResourceKind, id: string, isActive: boolean): Promise<void> {
  await mutate(`${RESOURCE_PATH[kind].setActive}/${encodeURIComponent(id)}`, { method: 'PUT', body: { isActive } });
  appCache.invalidate('admin.store-resource');
}

/* --------------------------- Advertisements --------------------------- */

export async function getAllAdvertisements(params: { storeId?: string; pageNumber?: number; pageSize?: number } = {}): Promise<Paged<AdminAd>> {
  const data = await requestData<unknown>(`/api/Advertisement/GetAll${pageQuery({ storeId: params.storeId, pageNumber: params.pageNumber ?? 1, pageSize: params.pageSize ?? 100 })}`);
  return parsePaged(data, parseAdminAd);
}

/**
 * GET /api/Advertisement/GetStoreAdvertisements?storeId&isApproved — one
 * store's management list, INCLUDING ads still waiting for approval.
 * This matters: `GetAll` is the public feed and returns approved ads
 * only (verified live even with a Super Admin token), so pending ads
 * submitted by store owners are invisible there — the approval queue
 * must be assembled from this per-store endpoint.
 */
export async function getStoreAdvertisementsAdmin(storeId: string, isApproved?: boolean): Promise<AdminAd[]> {
  const data = await requestData<unknown>(
    `/api/Advertisement/GetStoreAdvertisements${pageQuery({ storeId, isApproved, pageNumber: 1, pageSize: 100 })}`,
  );
  return parsePaged(data, parseAdminAd).items;
}

/**
 * PUT /api/Advertisement/Approve/{id} — Super Admin only (Owner gets 403).
 * An explicit empty JSON body is sent on purpose: the host answers
 * body-less PUTs with 411 Length Required before the app ever runs
 * (verified live 2026-12-03), while `{}` reaches the endpoint fine.
 */
export async function approveAdvertisement(id: string): Promise<void> {
  await mutate(`/api/Advertisement/Approve/${encodeURIComponent(id)}`, { method: 'PUT', body: {} });
  appCache.invalidate('admin.ads');
}

export async function deleteAdvertisement(id: string): Promise<void> {
  await mutate(`/api/Advertisement/Delete/${encodeURIComponent(id)}`, { method: 'DELETE' });
  appCache.invalidate('admin.ads');
}

export async function updateAdvertisement(id: string, body: { imageUrl: string | null; description: string | null; storeId: string; menuItemId: string; durationHours: number; isActive: boolean }): Promise<void> {
  await mutate(`/api/Advertisement/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
  appCache.invalidate('admin.ads');
}

export async function setAdvertisementActive(ad: AdminAd, isActive: boolean): Promise<void> {
  if (!ad.storeId || !ad.menuItemId) {
    throw new ApiError('invalid-response', 'Advertisement is missing its store/item link.');
  }
  await updateAdvertisement(ad.id, {
    imageUrl: ad.imageUrl,
    description: ad.description,
    storeId: ad.storeId,
    menuItemId: ad.menuItemId,
    durationHours: ad.durationHours ?? 24,
    isActive,
  });
  appCache.invalidate('admin.ads');
}

export async function uploadAdvertisementImage(file: File): Promise<string | undefined> {
  return uploadMultipartFile('/api/Advertisement/UploadImage', file);
}

export async function createAdvertisement(body: {
  imageUrl: string | null;
  description: string;
  storeId: string;
  menuItemId: string;
  durationHours: number;
  isActive: boolean;
}): Promise<void> {
  await mutate('/api/Advertisement/Create', { method: 'POST', body });
  appCache.invalidate('admin.ads');
}

export async function getAdvertisementById(id: string): Promise<AdminAd> {
  const data = await requestData<unknown>(`/api/Advertisement/GetById/${encodeURIComponent(id)}`);
  const parsed = parseAdminAd((data ?? {}) as Record<string, unknown>);
  if (!parsed) throw new ApiError('invalid-response', 'Advertisement payload is missing an id.');
  return parsed;
}

/* ------------------------------- Offers -------------------------------- */

export interface OfferSaveInput {
  titleAr: string;
  titleEn: string;
  startDate: string;
  endDate: string;
  discountPercentage: number;
  isFreeDelivery: boolean;
  maxUsage: number;
  isActive: boolean;
}

export async function getOffers(params: {
  storeId?: string;
  isActive?: boolean;
  isRunning?: boolean;
  pageNumber?: number;
  pageSize?: number;
} = {}): Promise<Paged<PlatformOffer>> {
  const data = await requestData<unknown>(
    `/api/Offer/GetAll${pageQuery({
      storeId: params.storeId,
      isActive: params.isActive,
      isRunning: params.isRunning,
      pageNumber: params.pageNumber ?? 1,
      pageSize: params.pageSize ?? 100,
    })}`,
  );
  return parsePaged(data, parsePlatformOffer);
}

export async function createOffer(storeId: string, input: OfferSaveInput): Promise<void> {
  await mutate('/api/Offer/Create', { method: 'POST', body: { storeId, ...input } });
  appCache.invalidate('admin.offers');
}

export async function getOfferById(id: string): Promise<PlatformOffer> {
  const data = await requestData<unknown>(`/api/Offer/GetById/${encodeURIComponent(id)}`);
  const parsed = parsePlatformOffer((data ?? {}) as Record<string, unknown>);
  if (!parsed) throw new ApiError('invalid-response', 'Offer payload is missing an id.');
  return parsed;
}

export async function updateOffer(id: string, input: OfferSaveInput): Promise<void> {
  await mutate(`/api/Offer/Update/${encodeURIComponent(id)}`, { method: 'PUT', body: input });
  appCache.invalidate('admin.offers');
}

export async function deleteOffer(id: string): Promise<void> {
  await mutate(`/api/Offer/Delete/${encodeURIComponent(id)}`, { method: 'DELETE' });
  appCache.invalidate('admin.offers');
}

/** Owner-scoped list shape, also readable by the Super Admin per store. */
export async function getStoreAdvertisements(storeId: string): Promise<AdminAd[]> {
  const data = await requestData<unknown>(
    `/api/Advertisement/GetStoreAdvertisements${pageQuery({ storeId, pageNumber: 1, pageSize: 100 })}`,
  );
  return parsePaged(data, parseAdminAd).items;
}

/* ------------------------------- Users -------------------------------- */

export async function getAllUsers(): Promise<AdminUser[]> {
  const data = await requestData<unknown>('/api/Account/GetAllUsers');
  return parsePaged(data, parseAdminUser).items;
}

export async function getUserByIdAdmin(id: string): Promise<AdminUser> {
  const data = await requestData<unknown>(`/api/Account/GetUserById/${encodeURIComponent(id)}`);
  const parsed = parseAdminUser((data ?? {}) as Record<string, unknown>);
  if (!parsed) throw new ApiError('invalid-response', 'User payload is missing an id.');
  return parsed;
}

/**
 * The three Account mutations below take only the id path parameter, but
 * they must still send an explicit empty JSON body: the host answers
 * body-less POSTs with 411 Length Required before the app ever runs
 * (verified live — see `approveAdvertisement`), so a body-less
 * ConfirmPhoneNumber never confirmed the customer (checkout stayed
 * blocked for them). `{}` reaches the endpoint fine; ASP.NET ignores the
 * unused body because the actions bind no request payload.
 */
export async function confirmUserPhoneNumber(id: string): Promise<void> {
  await mutate(`/api/Account/ConfirmPhoneNumber/${encodeURIComponent(id)}`, { method: 'POST', body: {} });
  appCache.invalidate('admin.users');
}

export async function archiveUser(id: string): Promise<void> {
  await mutate(`/api/Account/ArchiveUser/${encodeURIComponent(id)}`, { method: 'POST', body: {} });
  appCache.invalidate('admin.users');
}

export async function unarchiveUser(id: string): Promise<void> {
  await mutate(`/api/Account/UnarchiveUser/${encodeURIComponent(id)}`, { method: 'POST', body: {} });
  appCache.invalidate('admin.users');
}

/* ----------------------------- Commission ----------------------------- */

export async function getStoresCommissionSummary(onlyWithPending = false): Promise<CommissionStoreSummary[]> {
  const data = await requestData<unknown>(`/api/Commission/GetStoresSummary${pageQuery({ pageNumber: 1, pageSize: 100, onlyWithPending })}`);
  return parsePaged(data, parseCommissionStoreSummary).items;
}

export async function collectCommission(storeId: string, notes: string): Promise<void> {
  await mutate(`/api/Commission/Collect/${encodeURIComponent(storeId)}`, {
    method: 'POST',
    body: { notes: notes.trim() === '' ? null : notes.trim() },
  });
  appCache.invalidate('admin.commission');
}

export async function getCommissionCollections(storeId?: string): Promise<CommissionCollection[]> {
  const data = await requestData<unknown>(`/api/Commission/GetCollections${pageQuery({ storeId, pageNumber: 1, pageSize: 100 })}`);
  return parsePaged(data, parseCommissionCollection).items;
}

export async function getCommissionRate(): Promise<number | null> {
  const data = await requestData<unknown>('/api/Commission/GetRate');
  if (typeof data === 'number') return data;
  const record = (data ?? {}) as Record<string, unknown>;
  for (const key of ['commissionPercentage', 'rate', 'percentage', 'value']) {
    if (typeof record[key] === 'number') return record[key] as number;
  }
  return null;
}

export async function updateCommissionRate(commissionPercentage: number): Promise<void> {
  await mutate('/api/Commission/UpdateRate', { method: 'PUT', body: { commissionPercentage } });
  appCache.invalidate('admin.commission');
}

/* --------------------------- Platform orders -------------------------- */

export async function getPlatformOrders(
  params: {
    storeId?: string;
    status?: string;
    pageNumber?: number;
    pageSize?: number;
  } = {},
  options: { signal?: AbortSignal } = {},
): Promise<Paged<PlatformOrder>> {
  // `status` is a supported SERVER-SIDE filter (Swagger `Order/GetAll`):
  // sending it keeps pagination meaningful for active-order reconciliation
  // instead of filtering one page client-side.
  const parsedStatus = params.status !== undefined ? parseOrderStatus(params.status) : null;
  if (params.status !== undefined && parsedStatus === null) {
    throw new ApiError('invalid-request', 'Unknown order status filter.');
  }
  const data = await requestData<unknown>(
    `/api/Order/GetAll${pageQuery({
      storeId: params.storeId,
      status: parsedStatus ? orderStatusToInt(parsedStatus) : undefined,
      pageNumber: params.pageNumber ?? 1,
      pageSize: params.pageSize ?? 50,
    })}`,
    { signal: options.signal },
  );
  const parsed = parsePaged(data, parsePlatformOrder);
  return parsed;
}

/**
 * Fetches up to `maxOrders` recent platform orders (newest first) for the
 * analytics on the overview / orders screens. Analytics label this sample
 * honestly instead of implying full-history totals.
 */
export async function getRecentPlatformOrders(maxOrders = 300): Promise<PlatformOrder[]> {
  const pageSize = 100;
  const orders: PlatformOrder[] = [];
  for (let pageNumber = 1; orders.length < maxOrders; pageNumber += 1) {
    const page = await getPlatformOrders({ pageNumber, pageSize });
    orders.push(...page.items);
    if (page.items.length < pageSize) break;
    if (page.total !== null && orders.length >= page.total) break;
    if (pageNumber >= 10) break;
  }
  return orders.slice(0, maxOrders);
}

export async function updatePlatformOrderStatus(
  order: PlatformOrder,
  nextStatus: PlatformOrder['status'],
  driverId?: string | null,
): Promise<void> {
  const effectiveDriverId = driverId ?? order.deliveryDriverId;
  await mutate(`/api/Order/UpdateStatus/${encodeURIComponent(order.id)}`, {
    method: 'PUT',
    body: {
      status: orderStatusToInt(nextStatus),
      ...(effectiveDriverId ? { deliveryDriverId: effectiveDriverId } : {}),
    },
  });
  appCache.invalidate('admin.orders.recent');
}

/* ------------------------------ Catalog ------------------------------- */

export async function getMainCategories(): Promise<CatalogEntry[]> {
  const data = await requestData<unknown>('/api/MainCategory/GetAll');
  return parsePaged(data, parseCatalogEntry).items;
}

export async function createMainCategory(body: { nameAr: string; nameEn: string; iconUrl: string | null; displayOrder: number; isActive: boolean }): Promise<void> {
  await mutate('/api/MainCategory/Create', { method: 'POST', body });
  appCache.invalidate('admin.catalog');
}

export async function setMainCategoryActive(id: string, isActive: boolean): Promise<void> {
  await mutate(`/api/MainCategory/SetActive/${encodeURIComponent(id)}`, { method: 'PUT', body: { isActive } });
  appCache.invalidate('admin.catalog');
}

/** Updates an existing main category using the API's PUT /Update/{id} contract. */
export async function updateMainCategory(id: string, body: { nameAr: string; nameEn: string; iconUrl: string | null; displayOrder: number; isActive: boolean }): Promise<void> {
  await mutate(`/api/MainCategory/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
  appCache.invalidate('admin.catalog');
}

export interface GetCuisinesParams {
  onlyActive?: boolean;
  mainCategoryId?: string;
}

export async function getCuisines(params: GetCuisinesParams = {}): Promise<CatalogEntry[]> {
  const query = new URLSearchParams();
  if (params.onlyActive !== undefined) query.set('onlyActive', String(params.onlyActive));
  if (params.mainCategoryId) {
    if (!isUuid(params.mainCategoryId)) {
      throw new ApiError('invalid-request', 'Cuisine mainCategoryId must be a valid UUID.');
    }
    // Match Swagger query ordering and always send the endpoint's default
    // onlyActive=false explicitly when filtering by category.
    if (params.onlyActive === undefined) query.set('onlyActive', 'false');
    query.set('mainCategoryId', params.mainCategoryId);
  }
  const suffix = query.size ? `?${query.toString()}` : '';
  const data = await requestData<unknown>(`/api/Cuisine/GetAll${suffix}`);
  return parsePaged(data, parseCatalogEntry).items;
}

export interface SaveCuisineRequest {
  nameAr: string;
  nameEn: string;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
  mainCategoryId: string;
}

function requireCuisineCategoryId(id: string): void {
  if (!isUuid(id)) {
    throw new ApiError('invalid-request', 'Cuisine mainCategoryId must be a valid UUID.');
  }
}

export async function createCuisine(body: SaveCuisineRequest): Promise<void> {
  requireCuisineCategoryId(body.mainCategoryId);
  await mutate('/api/Cuisine/Create', { method: 'POST', body });
  appCache.invalidate('admin.catalog');
}

export async function updateCuisine(id: string, body: SaveCuisineRequest): Promise<void> {
  requireCuisineCategoryId(body.mainCategoryId);
  await mutate(`/api/Cuisine/Update/${encodeURIComponent(id)}`, { method: 'PUT', body });
  appCache.invalidate('admin.catalog');
}

export async function setCuisineActive(id: string, isActive: boolean): Promise<void> {
  await mutate(`/api/Cuisine/SetActive/${encodeURIComponent(id)}`, { method: 'PUT', body: { isActive } });
  appCache.invalidate('admin.catalog');
}

export async function uploadCuisineIcon(file: File): Promise<string | undefined> {
  return uploadMultipartFile('/api/Cuisine/UploadIcon', file);
}

export async function uploadMainCategoryIcon(file: File): Promise<string | undefined> {
  return uploadMultipartFile('/api/MainCategory/UploadIcon', file);
}

/* ------------------------------ Profile ------------------------------- */

export interface AdminProfile {
  userName: string | null;
  email: string | null;
  phoneNumber: string | null;
  address: string | null;
  role: string | null;
}

export async function getAdminProfile(): Promise<AdminProfile> {
  const data = await requestData<unknown>('/api/Account/GetProfile');
  const record = (data ?? {}) as Record<string, unknown>;
  const pick = (keys: string[]): string | null => {
    for (const key of keys) {
      if (typeof record[key] === 'string' && (record[key] as string).trim() !== '') return (record[key] as string).trim();
    }
    return null;
  };
  return {
    userName: pick(['userName', 'name', 'fullName']),
    email: pick(['email']),
    phoneNumber: pick(['phoneNumber', 'phone']),
    address: pick(['address']),
    role: pick(['role']),
  };
}

export async function updateAdminProfile(body: { userName: string; email: string; phoneNumber: string; address: string }): Promise<void> {
  await mutate('/api/Account/UpdateProfile', { method: 'PUT', body });
}

/**
 * PUT /api/Account/SaveFcmToken — registers a web-push device token.
 * Wired in the API layer; the settings UI can call it once the platform's
 * Firebase web config is supplied (no FCM project exists in this repo yet).
 */
export async function saveFcmToken(token: string): Promise<void> {
  await mutate('/api/Account/SaveFcmToken', { method: 'PUT', body: { token } });
}
