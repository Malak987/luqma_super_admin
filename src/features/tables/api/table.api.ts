import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { sameUuid } from '../../../lib/uuid';
import {
  isUuid,
  requireOwnerStoreScope,
  type OwnerStoreScope,
} from '../../store/domain/ownership';
import { TABLE_LIMITS } from '../domain/tableForm';
import type {
  SaveTableRequest,
  SetTableActiveRequest,
  TableData,
  TableInput,
  TableMutationResponse,
  TablesResponse,
  UpdateTableRequest,
} from './table.types';

function invalidTableRequest(message = 'Table fields are invalid.'): ApiError {
  return new ApiError('invalid-request', message);
}

function requireTableId(value: unknown): string {
  if (!isUuid(value)) {
    throw invalidTableRequest('Table ID must be a valid UUID.');
  }
  return value.trim();
}

function assertTableInput(value: unknown): asserts value is TableInput {
  if (!value || typeof value !== 'object') {
    throw invalidTableRequest();
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.name !== 'string') {
    throw invalidTableRequest('Table name is required.');
  }
  const trimmedName = candidate.name.trim();
  if (trimmedName.length === 0 || trimmedName.length > TABLE_LIMITS.maxNameLength) {
    throw invalidTableRequest('Table name must be 1–100 characters.');
  }
  if (
    typeof candidate.capacity !== 'number' ||
    !Number.isInteger(candidate.capacity) ||
    candidate.capacity < TABLE_LIMITS.minCapacity ||
    candidate.capacity > TABLE_LIMITS.maxCapacity
  ) {
    throw invalidTableRequest('Table capacity must be a positive integer.');
  }
}

export function serializeCreateTableRequest(
  scope: OwnerStoreScope | null | undefined,
  input: TableInput,
): SaveTableRequest {
  const verifiedScope = requireOwnerStoreScope(scope);
  assertTableInput(input);

  return {
    storeId: verifiedScope.storeId,
    name: input.name.trim(),
    capacity: input.capacity,
  };
}

export function serializeUpdateTableRequest(input: TableInput): UpdateTableRequest {
  assertTableInput(input);

  return {
    name: input.name.trim(),
    capacity: input.capacity,
  };
}

export function serializeSetTableActiveRequest(isActive: boolean): SetTableActiveRequest {
  if (typeof isActive !== 'boolean') {
    throw invalidTableRequest('Table activation status must be a boolean.');
  }
  return { isActive };
}

export function mapTable(value: unknown, scope: OwnerStoreScope): TableData {
  if (!value || typeof value !== 'object') {
    throw new ApiError('invalid-response', 'Table entry is malformed.');
  }

  const item = value as Record<string, unknown>;
  if (!isUuid(item.storeId) || !sameUuid(item.storeId, scope.storeId)) {
    throw new ApiError('ownership-unverified', 'The table belongs to another restaurant.');
  }

  if (
    !isUuid(item.id) ||
    typeof item.name !== 'string' ||
    typeof item.capacity !== 'number' ||
    !Number.isInteger(item.capacity) ||
    item.capacity < 0 ||
    typeof item.isActive !== 'boolean'
  ) {
    throw new ApiError('invalid-response', 'Table entry is missing required fields.');
  }

  return {
    id: item.id.trim(),
    storeId: item.storeId.trim(),
    name: item.name,
    capacity: item.capacity,
    isActive: item.isActive,
  };
}

export function parseTablesResponse(response: unknown, scope: OwnerStoreScope): TableData[] {
  const verifiedScope = requireOwnerStoreScope(scope);
  if (!isApiEnvelope(response)) {
    throw new ApiError('invalid-response', 'Tables GetAll returned an invalid envelope.');
  }
  if (!response.isSucceeded) {
    throw new ApiError('business', 'Tables GetAll request failed.');
  }
  if (!Array.isArray(response.data)) {
    throw new ApiError('invalid-response', 'Tables GetAll data is not a list.');
  }

  return response.data.map((item) => mapTable(item, verifiedScope));
}

function parseTableMutationResponse(
  response: unknown,
  scope: OwnerStoreScope,
  action: string,
): TableData | null {
  if (!isApiEnvelope(response)) {
    return null;
  }
  if (!response.isSucceeded) {
    throw new ApiError('business', `Table ${action} failed.`);
  }
  if (response.data && typeof response.data === 'object') {
    return mapTable(response.data, scope);
  }
  return null;
}

/**
 * GET /api/Tables/GetAll?storeId={storeId}[&isActive={boolean}].
 * Always sends `storeId` from the trusted Owner scope. Omits `isActive` by
 * default so both active and inactive tables are returned.
 */
export async function getTables(
  scope: OwnerStoreScope | null | undefined,
  isActive?: boolean,
  signal?: AbortSignal,
): Promise<TableData[]> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const query = new URLSearchParams({
    storeId: verifiedScope.storeId,
  });
  if (typeof isActive === 'boolean') {
    query.set('isActive', String(isActive));
  }

  const response = await apiRequest<TablesResponse>(`/api/Tables/GetAll?${query.toString()}`, {
    signal,
  });
  return parseTablesResponse(response, verifiedScope);
}

/** POST /api/Tables/Create with `{ storeId, name, capacity }`. */
export async function createTable(
  scope: OwnerStoreScope | null | undefined,
  input: TableInput,
  signal?: AbortSignal,
): Promise<TableData | null> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const body = serializeCreateTableRequest(verifiedScope, input);
  const response = await apiRequest<TableMutationResponse>('/api/Tables/Create', {
    method: 'POST',
    body,
    signal,
  });
  return parseTableMutationResponse(response, verifiedScope, 'creation');
}

/** PUT /api/Tables/Update/{id} with `{ name, capacity }`. */
export async function updateTable(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  input: TableInput,
  signal?: AbortSignal,
): Promise<TableData | null> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const verifiedId = requireTableId(id);
  const body = serializeUpdateTableRequest(input);
  const response = await apiRequest<TableMutationResponse>(`/api/Tables/Update/${verifiedId}`, {
    method: 'PUT',
    body,
    signal,
  });
  return parseTableMutationResponse(response, verifiedScope, 'update');
}

/** PUT /api/Tables/SetActive/{id} with `{ isActive }`. */
export async function setTableActive(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  isActive: boolean,
  signal?: AbortSignal,
): Promise<void> {
  requireOwnerStoreScope(scope);
  const verifiedId = requireTableId(id);
  const body = serializeSetTableActiveRequest(isActive);
  const response = await apiRequest<unknown>(`/api/Tables/SetActive/${verifiedId}`, {
    method: 'PUT',
    body,
    signal,
  });
  if (isApiEnvelope(response) && response.isSucceeded === false) {
    throw new ApiError('business', 'Table activation update failed.');
  }
}
