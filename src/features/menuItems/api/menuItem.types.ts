import type { ApiEnvelope } from '../../../lib/api/envelope';

/** Exact Swagger schema: SaveMenuItemOptionRequest */
export interface SaveMenuItemOptionRequest {
  nameAr: string;
  nameEn: string;
  price: number;
}

/** Exact Swagger schema: SaveMenuItemAddonRequest */
export interface SaveMenuItemAddonRequest {
  nameAr: string;
  nameEn: string;
  price: number;
  imageUrl: string | null;
}

/** Exact Swagger schema: SaveMenuItemRequest */
export interface SaveMenuItemRequest {
  menuCategoryId: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  price: number;
  compareAtPrice: number | null;
  imageUrl: string | null;
  isSoldByWeight: boolean;
  weightMin: number | null;
  weightMax: number | null;
  weightStep: number | null;
  isActive: boolean;
  options: SaveMenuItemOptionRequest[];
  addons: SaveMenuItemAddonRequest[];
}

/** Exact Swagger schema: SetMenuActiveRequest */
export interface SetMenuItemActiveRequest {
  isActive: boolean;
}

export interface MenuItemOptionData {
  id: string;
  nameAr: string;
  nameEn: string;
  price: number;
}

export interface MenuItemAddonData {
  id: string;
  nameAr: string;
  nameEn: string;
  price: number;
  imageUrl: string | null;
}

export interface MenuItemWeightRange {
  min: number;
  max: number;
  step: number;
}

/** Parsed item returned by GET /api/MenuItem/GetByCategory/{menuCategoryId}. */
export interface MenuItemData {
  id: string;
  menuCategoryId: string;
  menuCategoryNameAr: string;
  menuCategoryNameEn: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  price: number;
  compareAtPrice: number | null;
  imageUrl: string | null;
  isSoldByWeight: boolean;
  weight: MenuItemWeightRange | null;
  isActive: boolean;
  options: MenuItemOptionData[];
  addons: MenuItemAddonData[];
}

export type MenuItemsListResponse = ApiEnvelope<unknown[]>;

export interface MenuItemInput {
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  price: number;
  compareAtPrice: number | null;
  imageUrl: string | null;
  isSoldByWeight: boolean;
  weightMin: number | null;
  weightMax: number | null;
  weightStep: number | null;
  isActive: boolean;
  options: SaveMenuItemOptionRequest[];
  addons: SaveMenuItemAddonRequest[];
}
