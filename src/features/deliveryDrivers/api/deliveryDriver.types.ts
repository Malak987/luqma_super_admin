import type { ApiEnvelope } from '../../../lib/api/envelope';

/**
 * Normalized delivery driver record parsed defensively from
 * `GET /api/DeliveryDriver/GetAll?storeId={storeId}`.
 *
 * Note from LUQMA_OWNER_API_AUDIT.md: 0 driver records existed during the live
 * audit, so the item DTO shape was not observed live. Only fields corresponding
 * to the documented Swagger schemas (`id`, `storeId`, `name`, `phoneNumber`,
 * `motorcycleNumber`, `isActive`) are read; no extra fields are invented.
 */
export interface DeliveryDriverData {
  id: string;
  storeId: string | null;
  name: string;
  phoneNumber: string;
  motorcycleNumber: string;
  isActive: boolean;
}

export type DeliveryDriversResponse = ApiEnvelope<unknown[]>;

/** Verified Create request schema `SaveDeliveryDriverRequest` (`additionalProperties: false`). */
export interface SaveDeliveryDriverRequest {
  storeId: string;
  name: string;
  phoneNumber: string;
  motorcycleNumber: string;
}

/** Verified Update request schema `UpdateDeliveryDriverRequest` (`additionalProperties: false`). */
export interface UpdateDeliveryDriverRequest {
  name: string;
  phoneNumber: string;
  motorcycleNumber: string;
}

/** Verified SetActive request schema `SetDeliveryDriverActiveRequest` (`additionalProperties: false`). */
export interface SetDeliveryDriverActiveRequest {
  isActive: boolean;
}

/** Caller input for creating or updating a delivery driver. */
export interface DeliveryDriverInput {
  name: string;
  phoneNumber: string;
  motorcycleNumber: string;
}
