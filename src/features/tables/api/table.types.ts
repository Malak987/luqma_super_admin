import type { ApiEnvelope } from '../../../lib/api/envelope';

/** Verified table DTO returned by GET /api/Tables/GetAll, POST /api/Tables/Create, and PUT /api/Tables/Update/{id}. */
export interface TableData {
  id: string;
  storeId: string;
  name: string;
  capacity: number;
  isActive: boolean;
}

export type TablesResponse = ApiEnvelope<TableData[]>;
export type TableMutationResponse = ApiEnvelope<TableData>;

/** Verified Create request schema `SaveTableRequest` (`additionalProperties: false`). */
export interface SaveTableRequest {
  storeId: string;
  name: string;
  capacity: number;
}

/** Verified Update request schema `UpdateTableRequest` (`additionalProperties: false`). */
export interface UpdateTableRequest {
  name: string;
  capacity: number;
}

/** Verified SetActive request schema `SetTableActiveRequest` (`additionalProperties: false`). */
export interface SetTableActiveRequest {
  isActive: boolean;
}

/** Caller input for creating or updating a table (storeId comes exclusively from trusted scope). */
export interface TableInput {
  name: string;
  capacity: number;
}
