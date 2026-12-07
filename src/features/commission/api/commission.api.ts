import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { sameUuid } from '../../../lib/uuid';
import {
  isUuid,
  requireOwnerStoreScope,
  type OwnerStoreScope,
} from '../../store/domain/ownership';
import type { CommissionSummary } from '../domain/commission';
import type { CommissionSummaryResponse } from './commission.types';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | null {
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

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

/**
 * Maps the `GetMySummary` payload to the entry of the Owner's verified
 * restaurant. Entries belonging to any other store are never returned; a
 * payload that names a different store than the verified scope is rejected
 * as an ownership violation.
 */
export function mapCommissionSummary(
  data: unknown,
  scope: OwnerStoreScope,
): CommissionSummary | null {
  const items = Array.isArray(data) ? data : data ? [data] : [];
  for (const item of items) {
    const record = asRecord(item);
    if (!record || !isUuid(record.storeId)) continue;
    if (!sameUuid(record.storeId, scope.storeId)) {
      throw new ApiError('ownership-unverified', 'Commission summary belongs to another restaurant.');
    }
    const lastCollectedAt = firstString(record, ['lastCollectedAt', 'lastCollectionAt']);
    return {
      storeId: record.storeId.trim(),
      storeNameAr: firstString(record, ['storeNameAr']),
      storeNameEn: firstString(record, ['storeNameEn']),
      pendingCommission: firstNumber(record, ['pendingCommission', 'pendingAmount']) ?? 0,
      pendingOrdersCount: firstNumber(record, ['pendingOrdersCount', 'ordersCount']) ?? 0,
      lastCollectedAt:
        lastCollectedAt && Number.isFinite(Date.parse(lastCollectedAt))
          ? new Date(Date.parse(lastCollectedAt)).toISOString()
          : null,
    };
  }
  return null;
}

/**
 * GET /api/Commission/GetMySummary — the only Commission endpoint an Owner
 * may call (verified live: GetRate / GetCollections / GetStoresSummary /
 * Collect all answer 403 for the Owner role; collection itself is executed
 * by the Luqma Super Admin). Strictly scoped to the Owner's own restaurant.
 */
export async function getMyCommissionSummary(
  scope: OwnerStoreScope | null | undefined,
  signal?: AbortSignal,
): Promise<CommissionSummary | null> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const response = await apiRequest<CommissionSummaryResponse>('/api/Commission/GetMySummary', {
    signal,
  });
  if (!isApiEnvelope(response)) {
    throw new ApiError('invalid-response', 'Commission summary returned an invalid envelope.');
  }
  if (!response.isSucceeded) {
    throw new ApiError('business', 'Commission summary request failed.');
  }
  return mapCommissionSummary(response.data, verifiedScope);
}
