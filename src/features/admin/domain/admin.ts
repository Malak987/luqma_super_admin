import type { Locale } from '../../../i18n/locale';
import { parseOrderStatus, parseOrderType, type OrderStatus, type OrderType } from '../../orders/domain/orderStatus';

/**
 * Super Admin domain — platform-wide entities.
 *
 * The deployed Swagger publishes no response schemas, so every parser here
 * is deliberately tolerant: unknown fields are ignored, numeric strings are
 * coerced, and rows without a usable id are skipped instead of failing the
 * whole page. Nothing is invented — missing values stay null.
 */

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

export function firstNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

export function firstBoolean(record: Record<string, unknown>, keys: string[]): boolean | null {
  for (const key of keys) {
    if (typeof record[key] === 'boolean') return record[key] as boolean;
  }
  return null;
}

function parseDate(value: string | null): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export interface Paged<T> {
  items: T[];
  total: number | null;
}

/** Accepts a bare array or any of the paged envelope shapes the API uses. */
export function parsePaged<T>(data: unknown, parseItem: (record: Record<string, unknown>) => T | null): Paged<T> {
  const rows: unknown[] = Array.isArray(data)
    ? data
    : (() => {
        const record = asRecord(data);
        if (!record) return [];
        for (const key of ['items', 'data', 'results', 'records']) {
          if (Array.isArray(record[key])) return record[key] as unknown[];
        }
        return [];
      })();
  const items: T[] = [];
  for (const row of rows) {
    const record = asRecord(row);
    if (!record) continue;
    const parsed = parseItem(record);
    if (parsed) items.push(parsed);
  }
  const record = asRecord(data);
  const total = record ? firstNumber(record, ['totalCount', 'total', 'count']) : null;
  return { items, total: total ?? (Array.isArray(data) ? items.length : null) };
}

/* ------------------------------- Stores ------------------------------- */

export interface AdminStore {
  id: string;
  nameAr: string | null;
  nameEn: string | null;
  phoneNumber: string | null;
  address: string | null;
  iconUrl: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  mainCategoryId: string | null;
  mainCategoryNameAr: string | null;
  mainCategoryNameEn: string | null;
  openTime: string | null;
  closeTime: string | null;
  priceLevel: number | null;
  averageRating: number | null;
  ratingsCount: number | null;
  deliveryTimeMinutes: number | null;
  deliveryFee: number | null;
  /** Store-set table (dine-in) service percentage — backend `taxPercentage`. */
  taxPercentage: number | null;
  latitude: number | null;
  longitude: number | null;
  isActive: boolean;
  isOpenNow: boolean | null;
  ownerId: string | null;
  ownerEmail: string | null;
  images: string[];
}

export function storeDisplayName(store: AdminStore, locale: Locale): string {
  return (locale === 'ar' ? store.nameAr || store.nameEn : store.nameEn || store.nameAr) || store.id;
}

export function parseAdminStore(record: Record<string, unknown>): AdminStore | null {
  const id = firstString(record, ['id', 'storeId']);
  if (!id) return null;
  const latitude = firstNumber(record, ['latitude', 'lat']);
  const longitude = firstNumber(record, ['longitude', 'lng', 'lon']);
  return {
    id,
    nameAr: firstString(record, ['nameAr', 'storeNameAr']),
    nameEn: firstString(record, ['nameEn', 'storeNameEn', 'name']),
    phoneNumber: firstString(record, ['phoneNumber', 'phone']),
    address: firstString(record, ['address']),
    iconUrl: firstString(record, ['iconUrl', 'imageUrl', 'logoUrl']),
    descriptionAr: firstString(record, ['descriptionAr']),
    descriptionEn: firstString(record, ['descriptionEn']),
    mainCategoryId: firstString(record, ['mainCategoryId']),
    mainCategoryNameAr: firstString(record, ['mainCategoryNameAr']),
    mainCategoryNameEn: firstString(record, ['mainCategoryNameEn', 'mainCategoryName']),
    openTime: firstString(record, ['openTime', 'openingTime']),
    closeTime: firstString(record, ['closeTime', 'closingTime']),
    priceLevel: firstNumber(record, ['priceLevel']),
    averageRating: firstNumber(record, ['averageRating', 'rating', 'avgRating']),
    ratingsCount: firstNumber(record, ['ratingsCount', 'ratingCount', 'totalRatings']),
    deliveryTimeMinutes: firstNumber(record, ['deliveryTimeMinutes', 'deliveryTime']),
    deliveryFee: firstNumber(record, ['deliveryFee']),
    taxPercentage: firstNumber(record, ['taxPercentage', 'servicePercentage', 'serviceChargePercentage']),
    latitude: latitude !== null && longitude !== null && latitude === 0 && longitude === 0 ? null : latitude,
    longitude: latitude !== null && longitude !== null && latitude === 0 && longitude === 0 ? null : longitude,
    isActive: firstBoolean(record, ['isActive', 'active']) ?? true,
    isOpenNow: firstBoolean(record, ['isOpenNow', 'isOpen']),
    ownerId: firstString(record, ['ownerId']),
    ownerEmail: firstString(record, ['ownerEmail']),
    images: Array.isArray(record.images)
      ? record.images.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      : Array.isArray(record.imageUrls)
        ? record.imageUrls.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
        : [],
  };
}

/* ------------------------------- Users -------------------------------- */

export interface AdminUser {
  id: string;
  userName: string | null;
  email: string | null;
  phoneNumber: string | null;
  phoneNumberConfirmed: boolean | null;
  role: string | null;
  isArchived: boolean | null;
  createdAt: string | null;
}

export function parseAdminUser(record: Record<string, unknown>): AdminUser | null {
  const id = firstString(record, ['id', 'userId']);
  if (!id) return null;
  const roleRaw = record.role ?? record.userRole;
  return {
    id,
    userName: firstString(record, ['userName', 'name', 'fullName']),
    email: firstString(record, ['email']),
    phoneNumber: firstString(record, ['phoneNumber', 'phone']),
    phoneNumberConfirmed: firstBoolean(record, [
      'phoneNumberConfirmed',
      'isPhoneNumberConfirmed',
      'phoneConfirmed',
      'isPhoneConfirmed',
    ]),
    role: typeof roleRaw === 'string' ? roleRaw : typeof roleRaw === 'number' ? String(roleRaw) : null,
    isArchived: firstBoolean(record, ['isArchived', 'archived', 'isDeleted', 'isBlocked']),
    // Live DTO uses `createAt` (verified 2026-12-03 with a Super Admin token).
    createdAt: parseDate(firstString(record, ['createdAt', 'createAt', 'creationDate', 'registeredAt'])),
  };
}

/* --------------------------- Advertisements --------------------------- */

export interface AdminAd {
  id: string;
  storeId: string | null;
  storeNameAr: string | null;
  storeNameEn: string | null;
  menuItemId: string | null;
  imageUrl: string | null;
  description: string | null;
  durationHours: number | null;
  isActive: boolean;
  isApproved: boolean;
  createdAt: string | null;
  /** Current item price and its pre-discount price (compare-at), when the
   *  backend includes them — together they mark the ad as an offer. */
  menuItemPrice: number | null;
  menuItemCompareAtPrice: number | null;
}

/** Same defensive approval parsing as the Owner dashboard. */
export function parseIsApproved(record: Record<string, unknown>): boolean {
  if (typeof record.isApproved === 'boolean') return record.isApproved;
  if (typeof record.approved === 'boolean') return record.approved;
  if (typeof record.approvalStatus === 'string') {
    const value = record.approvalStatus.trim().toLowerCase();
    if (value === 'approved') return true;
    if (value === 'pending' || value === 'rejected') return false;
  }
  return true;
}

export function parseAdminAd(record: Record<string, unknown>): AdminAd | null {
  const id = firstString(record, ['id', 'advertisementId']);
  if (!id) return null;
  return {
    id,
    storeId: firstString(record, ['storeId']),
    storeNameAr: firstString(record, ['storeNameAr']),
    storeNameEn: firstString(record, ['storeNameEn', 'storeName']),
    menuItemId: firstString(record, ['menuItemId']),
    imageUrl: firstString(record, ['imageUrl', 'iconUrl']),
    description: firstString(record, ['description', 'title', 'text']),
    durationHours: firstNumber(record, ['durationHours', 'duration']),
    isActive: firstBoolean(record, ['isActive', 'active']) ?? false,
    isApproved: parseIsApproved(record),
    createdAt: parseDate(firstString(record, ['createdDateTime', 'createdAt', 'createdOn'])),
    menuItemPrice: firstNumber(record, ['menuItemPrice', 'price']),
    menuItemCompareAtPrice: firstNumber(record, ['menuItemCompareAtPrice', 'compareAtPrice']),
  };
}

export type AdDisplayStatus = 'pending' | 'live' | 'off' | 'approved-off';

export function adDisplayStatus(ad: AdminAd): AdDisplayStatus {
  if (!ad.isApproved) return 'pending';
  return ad.isActive ? 'live' : 'approved-off';
}

/**
 * Merge the public feed (`GetAll`, approved ads only) with per-store
 * management lists (`GetStoreAdvertisements`, includes pending) into one
 * approval-queue list. De-duplicated by ad id; feed entries win on ties,
 * then unseen store-list entries are appended in order.
 */
export function mergeAdvertisements(
  feed: readonly AdminAd[],
  storeLists: readonly AdminAd[],
): AdminAd[] {
  const seen = new Set<string>();
  const merged: AdminAd[] = [];
  for (const ad of [...feed, ...storeLists]) {
    const key = ad.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(ad);
  }
  return merged;
}

/* ------------------------------- Offers -------------------------------- */

/**
 * Platform offer (POST/GET /api/Offer/*) — a store-level discount code:
 * percentage off and/or free delivery, valid in a date window with an
 * optional usage cap. `isRunning` is the server's own verdict (active +
 * inside the window + usage left). Checkout accepts `offerId` and the
 * order then carries `discountAmount`.
 */
export interface PlatformOffer {
  id: string;
  storeId: string | null;
  storeNameAr: string | null;
  storeNameEn: string | null;
  titleAr: string | null;
  titleEn: string | null;
  startDate: string | null;
  endDate: string | null;
  discountPercentage: number;
  isFreeDelivery: boolean;
  maxUsage: number | null;
  usedCount: number;
  remainingUsage: number | null;
  isActive: boolean;
  isRunning: boolean;
  createdAt: string | null;
}

export function parsePlatformOffer(record: Record<string, unknown>): PlatformOffer | null {
  const id = firstString(record, ['id', 'offerId']);
  if (!id) return null;
  return {
    id,
    storeId: firstString(record, ['storeId']),
    storeNameAr: firstString(record, ['storeNameAr']),
    storeNameEn: firstString(record, ['storeNameEn', 'storeName']),
    titleAr: firstString(record, ['titleAr']),
    titleEn: firstString(record, ['titleEn', 'title']),
    startDate: parseDate(firstString(record, ['startDate', 'startsAt'])),
    endDate: parseDate(firstString(record, ['endDate', 'endsAt'])),
    discountPercentage: firstNumber(record, ['discountPercentage', 'discount']) ?? 0,
    isFreeDelivery: firstBoolean(record, ['isFreeDelivery', 'freeDelivery']) ?? false,
    maxUsage: firstNumber(record, ['maxUsage']),
    usedCount: firstNumber(record, ['usedCount']) ?? 0,
    remainingUsage: firstNumber(record, ['remainingUsage']),
    isActive: firstBoolean(record, ['isActive', 'active']) ?? false,
    isRunning: firstBoolean(record, ['isRunning', 'running']) ?? false,
    createdAt: parseDate(firstString(record, ['createdDateTime', 'createdAt'])),
  };
}

export function offerTitle(offer: PlatformOffer, locale: 'ar' | 'en'): string {
  return (locale === 'ar' ? offer.titleAr || offer.titleEn : offer.titleEn || offer.titleAr) ?? offer.id;
}

/* ----------------------------- Commission ----------------------------- */

export interface CommissionStoreSummary {
  storeId: string;
  storeNameAr: string | null;
  storeNameEn: string | null;
  pendingCommission: number;
  pendingOrdersCount: number;
  totalCollectedCommission: number;
  collectionsCount: number;
  isAllCollected: boolean;
  lastCollectedAt: string | null;
}

export function parseCommissionStoreSummary(record: Record<string, unknown>): CommissionStoreSummary | null {
  const storeId = firstString(record, ['storeId', 'id']);
  if (!storeId) return null;
  return {
    storeId,
    storeNameAr: firstString(record, ['storeNameAr']),
    storeNameEn: firstString(record, ['storeNameEn', 'storeName']),
    pendingCommission: firstNumber(record, ['pendingCommission', 'pendingAmount', 'pending']) ?? 0,
    pendingOrdersCount: firstNumber(record, ['pendingOrdersCount', 'ordersCount']) ?? 0,
    totalCollectedCommission:
      firstNumber(record, ['totalCollectedCommission', 'collectedCommission', 'totalCollected']) ?? 0,
    collectionsCount: firstNumber(record, ['collectionsCount', 'collections']) ?? 0,
    isAllCollected: firstBoolean(record, ['isAllCollected']) ?? false,
    lastCollectedAt: parseDate(firstString(record, ['lastCollectedAt', 'lastCollectionAt'])),
  };
}

export interface CommissionCollection {
  id: string;
  storeId: string | null;
  storeNameAr: string | null;
  storeNameEn: string | null;
  amount: number | null;
  ordersCount: number | null;
  collectedByUserId: string | null;
  notes: string | null;
  collectedAt: string | null;
}

export function parseCommissionCollection(record: Record<string, unknown>): CommissionCollection | null {
  const id = firstString(record, ['id', 'collectionId']);
  if (!id) return null;
  return {
    id,
    storeId: firstString(record, ['storeId']),
    storeNameAr: firstString(record, ['storeNameAr']),
    storeNameEn: firstString(record, ['storeNameEn', 'storeName']),
    amount: firstNumber(record, ['amount', 'collectedAmount', 'commissionAmount']),
    ordersCount: firstNumber(record, ['ordersCount', 'orders']),
    collectedByUserId: firstString(record, ['collectedByUserId', 'collectedBy']),
    notes: firstString(record, ['notes', 'note']),
    collectedAt: parseDate(firstString(record, ['collectedAt', 'collectionDate', 'createdAt'])),
  };
}

/* --------------------------- Platform orders -------------------------- */

export interface PlatformOrderLine {
  nameAr: string | null;
  nameEn: string | null;
  quantity: number;
  unitPrice: number | null;
  lineTotal: number | null;
}

export interface PlatformOrder {
  id: string;
  storeId: string | null;
  storeNameAr: string | null;
  storeNameEn: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerId?: string | null;
  status: OrderStatus;
  orderType: OrderType;
  total: number;
  subtotal: number | null;
  deliveryFee: number | null;
  /** Dine-in table service — backend charges it into `taxAmount`. */
  serviceFee: number | null;
  /** Offer discount — backend `discountAmount` when Checkout used an offer. */
  discount: number | null;
  commissionAmount: number | null;
  itemsCount: number;
  lines: PlatformOrderLine[];
  tableName: string | null;
  driverName: string | null;
  notes: string | null;
  createdAt: string | null;
  deliveryDriverId: string | null;
}

export function parsePlatformOrder(record: Record<string, unknown>): PlatformOrder | null {
  const id = firstString(record, ['id', 'orderId']);
  if (!id) return null;
  const items = record.items ?? record.orderItems ?? record.lines;
  const lines: PlatformOrderLine[] = [];
  if (Array.isArray(items)) {
    for (const item of items) {
      const itemRecord = asRecord(item);
      if (!itemRecord) continue;
      lines.push({
        nameAr: firstString(itemRecord, ['nameAr', 'itemNameAr']),
        nameEn: firstString(itemRecord, ['nameEn', 'itemNameEn', 'name']),
        quantity: firstNumber(itemRecord, ['quantity', 'qty']) ?? 1,
        unitPrice: firstNumber(itemRecord, ['unitPrice', 'price']),
        lineTotal: firstNumber(itemRecord, ['lineTotal', 'total']),
      });
    }
  }
  const driver = asRecord(record.deliveryDriver);
  return {
    id,
    storeId: firstString(record, ['storeId']),
    storeNameAr: firstString(record, ['storeNameAr']),
    storeNameEn: firstString(record, ['storeNameEn', 'storeName']),
    customerName: firstString(record, ['customerName', 'userName']),
    // Live DTO: `customerPhoneNumber` and `createdDateTime` (verified live).
    customerPhone: firstString(record, ['customerPhoneNumber', 'customerPhone', 'phoneNumber', 'phone']),
    customerId: firstString(record, ['userId', 'customerId', 'customerUserId']),
    status: parseOrderStatus(record.status) ?? 'pending',
    orderType: parseOrderType(record.orderType ?? record.type) ?? 'delivery',
    total: firstNumber(record, ['total', 'totalAmount', 'grandTotal']) ?? 0,
    subtotal: firstNumber(record, ['subTotal', 'subtotal']),
    deliveryFee: firstNumber(record, ['deliveryFee']),
    serviceFee: firstNumber(record, ['serviceFee', 'taxAmount']),
    discount: firstNumber(record, ['discount', 'discountAmount']),
    commissionAmount: firstNumber(record, ['commissionAmount']),
    itemsCount:
      lines.length > 0
        ? lines.reduce((sum, line) => sum + line.quantity, 0)
        : (firstNumber(record, ['itemsCount', 'totalItems']) ?? 0),
    lines,
    tableName: firstString(record, ['tableName']),
    driverName:
      firstString(record, ['deliveryDriverName']) ??
      (driver ? firstString(driver, ['name', 'driverName', 'fullName']) : null),
    notes: firstString(record, ['notes', 'note']),
    createdAt: parseDate(firstString(record, ['createdDateTime', 'createdAt', 'orderDate', 'createdOn'])),
    deliveryDriverId:
      firstString(record, ['deliveryDriverId', 'driverId']) ??
      (driver ? firstString(driver, ['id', 'driverId']) : null),
  };
}

/* ------------------------------ Catalog ------------------------------- */

export interface CatalogEntry {
  id: string;
  nameAr: string | null;
  nameEn: string | null;
  iconUrl: string | null;
  displayOrder: number | null;
  isActive: boolean;
  storeId: string | null;
  /** Parent category for Cuisine entries, supplied by the Cuisine API. */
  mainCategoryId: string | null;
}

export function catalogName(entry: CatalogEntry, locale: Locale): string {
  return (locale === 'ar' ? entry.nameAr || entry.nameEn : entry.nameEn || entry.nameAr) || entry.id;
}

export function parseCatalogEntry(record: Record<string, unknown>): CatalogEntry | null {
  const id = firstString(record, ['id']);
  if (!id) return null;
  return {
    id,
    nameAr: firstString(record, ['nameAr']),
    nameEn: firstString(record, ['nameEn', 'name']),
    iconUrl: firstString(record, ['iconUrl', 'imageUrl']),
    displayOrder: firstNumber(record, ['displayOrder', 'sortOrder']),
    isActive: firstBoolean(record, ['isActive', 'active']) ?? true,
    storeId: firstString(record, ['storeId']),
    mainCategoryId: firstString(record, ['mainCategoryId']),
  };
}

/* ------------------------- Store detail lists ------------------------- */

export interface NamedEntry {
  id: string;
  name: string | null;
  detail: string | null;
  isActive: boolean;
  nameAr: string | null;
  nameEn: string | null;
  categoryId: string | null;
  price: number | null;
  compareAtPrice: number | null;
  imageUrl: string | null;
  phoneNumber: string | null;
  motorcycleNumber: string | null;
  capacity: number | null;
}

export function parseNamedEntry(record: Record<string, unknown>): NamedEntry | null {
  const id = firstString(record, ['id']);
  if (!id) return null;
  return {
    id,
    name: firstString(record, ['nameAr', 'nameEn', 'name', 'userName', 'tableNumber', 'number']),
    detail:
      firstString(record, ['phoneNumber', 'phone', 'motorcycleNumber', 'descriptionAr']) ??
      (firstNumber(record, ['price', 'capacity', 'seats']) !== null
        ? String(firstNumber(record, ['price', 'capacity', 'seats']))
        : null),
    isActive: firstBoolean(record, ['isActive', 'active']) ?? true,
    nameAr: firstString(record, ['nameAr']),
    nameEn: firstString(record, ['nameEn', 'name']),
    categoryId: firstString(record, ['menuCategoryId', 'categoryId']),
    price: firstNumber(record, ['price']),
    compareAtPrice: firstNumber(record, ['compareAtPrice']),
    imageUrl: firstString(record, ['imageUrl', 'iconUrl']),
    phoneNumber: firstString(record, ['phoneNumber', 'phone']),
    motorcycleNumber: firstString(record, ['motorcycleNumber']),
    capacity: firstNumber(record, ['capacity', 'seats']),
  };
}

/* ------------------------------ Ratings ------------------------------- */

export interface StoreRatingEntry {
  id: string;
  userName: string | null;
  rating: number | null;
  comment: string | null;
  createdAt: string | null;
}

export interface StoreRatings {
  average: number | null;
  count: number | null;
  entries: StoreRatingEntry[];
}

export function parseStoreRatings(data: unknown): StoreRatings {
  const record = asRecord(data);
  if (!record) return { average: null, count: null, entries: [] };
  const list = Array.isArray(record.ratings)
    ? record.ratings
    : Array.isArray(record.items)
      ? record.items
      : Array.isArray(data)
        ? (data as unknown[])
        : [];
  const entries: StoreRatingEntry[] = [];
  for (const row of list) {
    const item = asRecord(row);
    if (!item) continue;
    const id = firstString(item, ['id']);
    if (!id) continue;
    entries.push({
      id,
      userName: firstString(item, ['userName', 'customerName', 'name']),
      rating: firstNumber(item, ['rating', 'rate', 'stars']),
      comment: firstString(item, ['comment', 'review', 'text']),
      createdAt: parseDate(firstString(item, ['createdDateTime', 'createdAt', 'date'])),
    });
  }
  // Live DTO carries the aggregate on each rating row
  // (`storeAverageRating` / `storeRatingsCount`), not at the top level.
  const firstRow = list.length > 0 ? asRecord(list[0]) : null;
  return {
    average:
      firstNumber(record, ['averageRating', 'average', 'avgRating']) ??
      (firstRow ? firstNumber(firstRow, ['storeAverageRating']) : null),
    count:
      firstNumber(record, ['ratingsCount', 'count', 'totalRatings']) ??
      (firstRow ? firstNumber(firstRow, ['storeRatingsCount']) : null) ??
      entries.length,
    entries,
  };
}
