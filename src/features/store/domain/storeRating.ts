import { ApiError } from '../../../lib/api/errors';
import { isUuid, sameUuid } from '../../../lib/uuid';
import type { OwnerStoreScope } from './ownership';

/** One customer rating/comment for the Owner's restaurant. */
export interface StoreRating {
  id: string;
  rating: number;
  comment: string | null;
  authorName: string | null;
  createdAt: string | null;
}

export interface StoreRatingsPage {
  ratings: StoreRating[];
  /** Store-wide average reported by the API itself (never a stale cached value). */
  average: number | null;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return null;
}

function parseRatingValue(record: Record<string, unknown>): number | null {
  for (const key of ['rating', 'stars', 'score', 'value', 'rate']) {
    const value = record[key];
    const parsed =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim() !== ''
          ? Number(value)
          : NaN;
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
      return Math.round(parsed * 2) / 2;
    }
  }
  return null;
}

function parseCreatedAt(record: Record<string, unknown>): string | null {
  const raw = firstString(record, ['createdAt', 'createdDateTime', 'date', 'ratedAt', 'created']);
  if (!raw || !Number.isFinite(Date.parse(raw))) {
    return null;
  }
  return new Date(Date.parse(raw)).toISOString();
}

function parseAuthor(record: Record<string, unknown>): string | null {
  const direct = firstString(record, ['userName', 'customerName', 'authorName', 'name', 'fullName']);
  if (direct) {
    return direct;
  }
  const nested = asRecord(record.user) ?? asRecord(record.customer);
  return nested ? firstString(nested, ['name', 'userName', 'fullName']) : null;
}

function mapRating(value: unknown, index: number, scope: OwnerStoreScope): StoreRating | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  // Never surface a rating that belongs to another restaurant.
  const rawStoreId = record.storeId;
  if (rawStoreId !== undefined && rawStoreId !== null) {
    if (!isUuid(rawStoreId) || !sameUuid(rawStoreId, scope.storeId)) {
      return null;
    }
  }
  const rating = parseRatingValue(record);
  if (rating === null) {
    return null;
  }
  const id = firstString(record, ['id', 'ratingId']);
  return {
    id: id ?? `rating-${index}`,
    rating,
    comment: firstString(record, ['comment', 'review', 'text', 'message', 'notes']),
    authorName: parseAuthor(record),
    createdAt: parseCreatedAt(record),
  };
}

/**
 * Maps the `GET /api/Store/Ratings/{id}` payload. Swagger publishes no
 * response schema for this endpoint, so the mapper accepts the paginated
 * envelope data (`items`) or a bare list and degrades gracefully per item.
 */
export function mapStoreRatingsPage(
  data: unknown,
  scope: OwnerStoreScope,
  query: { pageNumber: number; pageSize: number },
): StoreRatingsPage {
  let rawItems: unknown[] | null = null;
  let totalCount: number | null = null;
  let totalPages: number | null = null;
  let pageNumber: number | null = null;
  let hasNextPage: boolean | null = null;
  let hasPreviousPage: boolean | null = null;

  if (Array.isArray(data)) {
    rawItems = data;
  } else {
    const record = asRecord(data);
    if (record) {
      const nested = record.items ?? record.ratings ?? record.data;
      if (Array.isArray(nested)) {
        rawItems = nested;
      }
      if (typeof record.totalCount === 'number') totalCount = record.totalCount;
      if (typeof record.totalPages === 'number') totalPages = record.totalPages;
      if (typeof record.pageNumber === 'number') pageNumber = record.pageNumber;
      if (typeof record.hasNextPage === 'boolean') hasNextPage = record.hasNextPage;
      if (typeof record.hasPreviousPage === 'boolean') hasPreviousPage = record.hasPreviousPage;
    }
  }

  if (!rawItems) {
    throw new ApiError('invalid-response', 'Ratings data is not a list.');
  }

  const ratings = rawItems
    .map((item, index) => mapRating(item, index, scope))
    .filter((item): item is StoreRating => item !== null);
  // The API reports the store-wide summary on the payload / first items
  // (`storeAverageRating`, `storeRatingsCount`) — prefer it over any cached
  // store object so a fresh rating is reflected immediately.
  const dataRecord = asRecord(data);
  const summaryAverage =
    (dataRecord && typeof dataRecord.storeAverageRating === 'number'
      ? dataRecord.storeAverageRating
      : null) ??
    (dataRecord && typeof dataRecord.averageRating === 'number' ? dataRecord.averageRating : null) ??
    (() => {
      const first = rawItems[0] ? asRecord(rawItems[0]) : null;
      return first && typeof first.storeAverageRating === 'number' ? first.storeAverageRating : null;
    })();
  const summaryCount =
    dataRecord && typeof dataRecord.storeRatingsCount === 'number'
      ? dataRecord.storeRatingsCount
      : null;
  const resolvedTotalCount = totalCount ?? summaryCount ?? ratings.length;
  const resolvedTotalPages =
    totalPages ?? Math.max(1, Math.ceil(resolvedTotalCount / query.pageSize));
  const resolvedPageNumber = pageNumber ?? query.pageNumber;

  return {
    ratings,
    average: summaryAverage,
    pageNumber: resolvedPageNumber,
    pageSize: query.pageSize,
    totalCount: resolvedTotalCount,
    totalPages: resolvedTotalPages,
    hasNextPage: hasNextPage ?? resolvedPageNumber < resolvedTotalPages,
    hasPreviousPage: hasPreviousPage ?? resolvedPageNumber > 1,
  };
}

/** Counts per star value (5..1) for the distribution bars. */
export function ratingDistribution(ratings: readonly StoreRating[]): { stars: number; count: number }[] {
  return [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: ratings.filter((item) => Math.round(item.rating) === stars).length,
  }));
}

export function averageOfRatings(ratings: readonly StoreRating[]): number | null {
  if (ratings.length === 0) {
    return null;
  }
  return ratings.reduce((sum, item) => sum + item.rating, 0) / ratings.length;
}
