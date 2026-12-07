import type { ApiEnvelope } from '../../../lib/api/envelope';

/**
 * Raw item of `GET /api/Commission/GetMySummary` (verified live 2026-12-03):
 * one entry per restaurant owned by the signed-in Owner. Swagger publishes
 * no response schema, so every field stays `unknown` until mapped.
 */
export interface CommissionSummaryData {
  storeId?: unknown;
  storeNameAr?: unknown;
  storeNameEn?: unknown;
  pendingCommission?: unknown;
  pendingOrdersCount?: unknown;
  lastCollectedAt?: unknown;
}

export type CommissionSummaryResponse = ApiEnvelope<CommissionSummaryData[] | null>;
