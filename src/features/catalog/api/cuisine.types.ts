import type { ApiEnvelope } from '../../../lib/api/envelope';

/** Read-only cuisine item returned by GET /api/Cuisine/GetAll. */
export interface CuisineData {
  id: string;
  nameAr: string;
  nameEn: string;
  imageUrl?: string | null;
  iconUrl?: string | null;
  displayOrder?: number;
  isActive: boolean;
}

export type CuisineResponse = ApiEnvelope<CuisineData[]>;
