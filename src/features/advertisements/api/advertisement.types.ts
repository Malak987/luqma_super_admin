import type { ApiEnvelope } from '../../../lib/api/envelope';

/**
 * Verified `SaveAdvertisementRequest` (live Swagger, additionalProperties:
 * false). There is NO approval field in the request: `isActive` expresses
 * the Owner's on/off intent, while visibility to customers is gated by the
 * Super Admin approval (`isApproved` on the DTO, set only via the
 * admin-only `PUT /api/Advertisement/Approve/{id}`).
 */
export interface SaveAdvertisementRequest {
  imageUrl: string | null;
  description: string | null;
  storeId: string;
  menuItemId: string;
  durationHours: number;
  isActive: boolean;
}

export type AdvertisementResponse = ApiEnvelope<unknown>;
export type AdvertisementsListResponse = ApiEnvelope<unknown>;
