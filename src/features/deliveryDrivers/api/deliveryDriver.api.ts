import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { sameUuid } from '../../../lib/uuid';
import {
  isUuid,
  requireOwnerStoreScope,
  type OwnerStoreScope,
} from '../../store/domain/ownership';
import {
  DELIVERY_DRIVER_LIMITS,
  validateDeliveryDriverForm,
} from '../domain/deliveryDriverForm';
import type {
  DeliveryDriverData,
  DeliveryDriverInput,
  DeliveryDriversResponse,
  SaveDeliveryDriverRequest,
  SetDeliveryDriverActiveRequest,
  UpdateDeliveryDriverRequest,
} from './deliveryDriver.types';

function invalidDriverRequest(message = 'Delivery driver fields are invalid.'): ApiError {
  return new ApiError('invalid-request', message);
}

function requireDriverId(value: unknown): string {
  if (!isUuid(value)) {
    throw invalidDriverRequest('Delivery driver ID must be a valid UUID.');
  }
  return value.trim();
}

function assertDeliveryDriverInput(value: unknown): asserts value is DeliveryDriverInput {
  if (!value || typeof value !== 'object') {
    throw invalidDriverRequest();
  }
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.name !== 'string' ||
    typeof candidate.phoneNumber !== 'string' ||
    typeof candidate.motorcycleNumber !== 'string'
  ) {
    throw invalidDriverRequest();
  }

  const errors = validateDeliveryDriverForm({
    name: candidate.name,
    phoneNumber: candidate.phoneNumber,
    motorcycleNumber: candidate.motorcycleNumber,
  });

  if (Object.keys(errors).length > 0) {
    throw invalidDriverRequest(
      `Delivery driver validation failed (name <= ${DELIVERY_DRIVER_LIMITS.maxNameLength} chars, valid phone, motorcycle number required).`,
    );
  }
}

export function serializeCreateDeliveryDriverRequest(
  scope: OwnerStoreScope | null | undefined,
  input: DeliveryDriverInput,
): SaveDeliveryDriverRequest {
  const verifiedScope = requireOwnerStoreScope(scope);
  assertDeliveryDriverInput(input);

  return {
    storeId: verifiedScope.storeId,
    name: input.name.trim(),
    phoneNumber: input.phoneNumber.trim(),
    motorcycleNumber: input.motorcycleNumber.trim(),
  };
}

export function serializeUpdateDeliveryDriverRequest(
  input: DeliveryDriverInput,
): UpdateDeliveryDriverRequest {
  assertDeliveryDriverInput(input);

  // All UpdateDeliveryDriverRequest fields are nullable in Swagger — always send
  // all three populated fields rather than an empty object.
  return {
    name: input.name.trim(),
    phoneNumber: input.phoneNumber.trim(),
    motorcycleNumber: input.motorcycleNumber.trim(),
  };
}

export function serializeSetDeliveryDriverActiveRequest(
  isActive: boolean,
): SetDeliveryDriverActiveRequest {
  if (typeof isActive !== 'boolean') {
    throw invalidDriverRequest('Delivery driver activation status must be a boolean.');
  }
  return { isActive };
}

export function mapDeliveryDriver(value: unknown, scope: OwnerStoreScope): DeliveryDriverData {
  if (!value || typeof value !== 'object') {
    throw new ApiError('invalid-response', 'Delivery driver entry is malformed.');
  }

  const item = value as Record<string, unknown>;

  let normalizedStoreId: string | null = null;
  if (item.storeId !== undefined && item.storeId !== null) {
    if (!isUuid(item.storeId) || !sameUuid(item.storeId, scope.storeId)) {
      throw new ApiError(
        'ownership-unverified',
        'The delivery driver belongs to another restaurant.',
      );
    }
    normalizedStoreId = item.storeId.trim();
  }

  if (
    !isUuid(item.id) ||
    typeof item.name !== 'string' ||
    typeof item.isActive !== 'boolean'
  ) {
    throw new ApiError('invalid-response', 'Delivery driver entry is missing required fields.');
  }

  const phoneNumber =
    item.phoneNumber === null || item.phoneNumber === undefined
      ? ''
      : typeof item.phoneNumber === 'string'
        ? item.phoneNumber
        : null;
  const motorcycleNumber =
    item.motorcycleNumber === null || item.motorcycleNumber === undefined
      ? ''
      : typeof item.motorcycleNumber === 'string'
        ? item.motorcycleNumber
        : null;

  if (phoneNumber === null || motorcycleNumber === null) {
    throw new ApiError('invalid-response', 'Delivery driver fields have invalid types.');
  }

  return {
    id: item.id.trim(),
    storeId: normalizedStoreId,
    name: item.name,
    phoneNumber,
    motorcycleNumber,
    isActive: item.isActive,
  };
}

export function parseDeliveryDriversResponse(
  response: unknown,
  scope: OwnerStoreScope,
): DeliveryDriverData[] {
  const verifiedScope = requireOwnerStoreScope(scope);
  if (!isApiEnvelope(response)) {
    throw new ApiError('invalid-response', 'DeliveryDriver GetAll returned an invalid envelope.');
  }
  if (!response.isSucceeded) {
    throw new ApiError('business', 'DeliveryDriver GetAll request failed.');
  }
  if (!Array.isArray(response.data)) {
    throw new ApiError('invalid-response', 'DeliveryDriver GetAll data is not a list.');
  }

  return response.data.map((item) => mapDeliveryDriver(item, verifiedScope));
}

function assertOptionalBusinessFailure(response: unknown, action: string): void {
  // DeliveryDriver Create, Update, and SetActive success response bodies are
  // NOT TESTED in LUQMA_OWNER_API_AUDIT.md. Do not assume an unverified DTO;
  // honor a failed envelope if one is returned and let callers re-fetch GetAll.
  if (isApiEnvelope(response) && response.isSucceeded === false) {
    throw new ApiError('business', `Delivery driver ${action} failed.`);
  }
}

/**
 * GET /api/DeliveryDriver/GetAll?storeId={storeId}[&isActive={boolean}].
 * Always sends `storeId` from the trusted Owner scope.
 */
export async function getDeliveryDrivers(
  scope: OwnerStoreScope | null | undefined,
  isActive?: boolean,
  signal?: AbortSignal,
): Promise<DeliveryDriverData[]> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const query = new URLSearchParams({
    storeId: verifiedScope.storeId,
  });
  if (typeof isActive === 'boolean') {
    query.set('isActive', String(isActive));
  }

  const response = await apiRequest<DeliveryDriversResponse>(
    `/api/DeliveryDriver/GetAll?${query.toString()}`,
    { signal },
  );
  return parseDeliveryDriversResponse(response, verifiedScope);
}

/** POST /api/DeliveryDriver/Create with `{ storeId, name, phoneNumber, motorcycleNumber }`. */
export async function createDeliveryDriver(
  scope: OwnerStoreScope | null | undefined,
  input: DeliveryDriverInput,
  signal?: AbortSignal,
): Promise<void> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const body = serializeCreateDeliveryDriverRequest(verifiedScope, input);
  const response = await apiRequest<unknown>('/api/DeliveryDriver/Create', {
    method: 'POST',
    body,
    signal,
  });
  assertOptionalBusinessFailure(response, 'creation');
}

/** PUT /api/DeliveryDriver/Update/{id} with `{ name, phoneNumber, motorcycleNumber }`. */
export async function updateDeliveryDriver(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  input: DeliveryDriverInput,
  signal?: AbortSignal,
): Promise<void> {
  requireOwnerStoreScope(scope);
  const verifiedId = requireDriverId(id);
  const body = serializeUpdateDeliveryDriverRequest(input);
  const response = await apiRequest<unknown>(`/api/DeliveryDriver/Update/${verifiedId}`, {
    method: 'PUT',
    body,
    signal,
  });
  assertOptionalBusinessFailure(response, 'update');
}

/** PUT /api/DeliveryDriver/SetActive/{id} with `{ isActive }`. */
export async function setDeliveryDriverActive(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  isActive: boolean,
  signal?: AbortSignal,
): Promise<void> {
  requireOwnerStoreScope(scope);
  const verifiedId = requireDriverId(id);
  const body = serializeSetDeliveryDriverActiveRequest(isActive);
  const response = await apiRequest<unknown>(`/api/DeliveryDriver/SetActive/${verifiedId}`, {
    method: 'PUT',
    body,
    signal,
  });
  assertOptionalBusinessFailure(response, 'activation update');
}
