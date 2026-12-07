import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { isUuid } from '../../../lib/uuid';
import type { CuisineData, CuisineResponse } from './cuisine.types';

export interface OwnerCuisineOption {
  id: string;
  nameAr: string;
  nameEn: string;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
}

function mapCuisine(value: unknown): OwnerCuisineOption {
  if (!value || typeof value !== 'object') {
    throw new ApiError('invalid-response', 'Cuisine item is malformed.');
  }

  const item = value as Record<string, unknown>;
  const imageCandidate = item.imageUrl ?? item.iconUrl ?? null;
  const displayOrder = item.displayOrder === undefined ? 0 : item.displayOrder;

  if (
    !isUuid(item.id) ||
    typeof item.nameAr !== 'string' ||
    typeof item.nameEn !== 'string' ||
    (imageCandidate !== null && typeof imageCandidate !== 'string') ||
    typeof displayOrder !== 'number' ||
    !Number.isInteger(displayOrder) ||
    typeof item.isActive !== 'boolean'
  ) {
    throw new ApiError('invalid-response', 'Cuisine item is missing required fields.');
  }

  return {
    id: item.id.trim(),
    nameAr: item.nameAr.trim(),
    nameEn: item.nameEn.trim(),
    imageUrl: typeof imageCandidate === 'string' && imageCandidate.trim() ? imageCandidate.trim() : null,
    displayOrder,
    isActive: item.isActive,
  };
}

/**
 * GET /api/Cuisine/GetAll?onlyActive=true — read-only lookup used by the
 * Store Details form to display localized cuisine names without exposing IDs.
 */
export async function getCuisines(
  onlyActive = true,
  signal?: AbortSignal,
): Promise<OwnerCuisineOption[]> {
  const query = new URLSearchParams({ onlyActive: String(onlyActive) });
  const response = await apiRequest<CuisineResponse>(
    `/api/Cuisine/GetAll?${query.toString()}`,
    { signal },
  );

  if (!isApiEnvelope(response)) {
    throw new ApiError('invalid-response', 'Cuisine returned an invalid envelope.');
  }
  if (!response.isSucceeded) {
    throw new ApiError('business', 'Cuisine request failed.');
  }
  if (!Array.isArray(response.data)) {
    throw new ApiError('invalid-response', 'Cuisine data is not a list.');
  }

  return response.data
    .map((item: CuisineData) => mapCuisine(item))
    .filter((item) => (onlyActive ? item.isActive : true))
    .sort((a, b) => a.displayOrder - b.displayOrder);
}
