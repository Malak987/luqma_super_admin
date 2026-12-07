import { isValidCoordinates } from '../../../lib/map/maplibreConfig';
import { isUuid } from '../../../lib/uuid';
import type { OwnerCuisineOption } from '../../catalog/api/cuisine.api';
import type { OwnerMainCategory } from '../../catalog/api/mainCategory.api';
import type { OwnerStoreUpdateRequest, PriceLevel } from '../api/store.types';
import type { OwnerStore } from './store';

export const STORE_LIMITS = {
  maxNameLength: 100,
  maxPhoneLength: 20,
  maxAddressLength: 300,
  maxDescriptionLength: 1000,
  minDeliveryTimeMinutes: 0,
  maxDeliveryTimeMinutes: 180,
  minDeliveryFee: 0,
  maxDeliveryFee: 10000,
} as const;

const PHONE_PATTERN = /^[0-9+\-\s()]{7,20}$/;
const TIME_INPUT_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface StoreFormValues {
  nameAr: string;
  nameEn: string;
  phoneNumber: string;
  address: string;
  iconUrl: string;
  descriptionAr: string;
  descriptionEn: string;
  mainCategoryId: string;
  openTime: string;
  closeTime: string;
  priceLevel: '1' | '2' | '3';
  deliveryTimeMinutes: string;
  deliveryFee: string;
  latitude: number | null;
  longitude: number | null;
  locationSource: 'saved' | 'gps' | 'manual' | null;
  cuisineIds: string[];
}

export type StoreFormErrorCode =
  | 'nameArRequired'
  | 'nameArMaxLength'
  | 'nameEnRequired'
  | 'nameEnMaxLength'
  | 'phoneRequired'
  | 'phoneInvalid'
  | 'addressRequired'
  | 'addressMaxLength'
  | 'descriptionArMaxLength'
  | 'descriptionEnMaxLength'
  | 'openTimeInvalid'
  | 'closeTimeInvalid'
  | 'priceLevelInvalid'
  | 'deliveryTimeInvalid'
  | 'deliveryFeeInvalid';

export type StoreFormErrors = Partial<Record<keyof StoreFormValues, StoreFormErrorCode>>;

export interface StoreCuisineResolution {
  ids: string[];
  editable: boolean;
}

function normalizeLabel(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** Converts backend HH:mm[:ss] to HTML time input HH:mm. */
export function toTimeInputValue(time: string | null): string {
  if (!time) {
    return '';
  }
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(time.trim());
  if (!match) {
    return '';
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return '';
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Converts HTML time input HH:mm to backend TimeOnly HH:mm:ss format. */
export function toApiTimeValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const seconds = match[3] ?? '00';
  return `${match[1]}:${match[2]}:${seconds}`;
}

export function resolveMainCategoryId(
  store: OwnerStore,
  mainCategories: OwnerMainCategory[],
): string {
  if (store.mainCategoryId && isUuid(store.mainCategoryId)) {
    return store.mainCategoryId;
  }

  const targetAr = normalizeLabel(store.mainCategoryNameAr);
  const targetEn = normalizeLabel(store.mainCategoryNameEn);
  if (!targetAr && !targetEn) {
    return '';
  }

  const matches = mainCategories.filter((cat) => {
    const arMatch = targetAr !== '' && normalizeLabel(cat.nameAr) === targetAr;
    const enMatch = targetEn !== '' && normalizeLabel(cat.nameEn) === targetEn;
    return arMatch || enMatch;
  });

  return matches.length === 1 ? matches[0].id : '';
}

/**
 * Resolves existing store cuisines against the loaded cuisine catalog.
 * Only enables editing when every existing store cuisine can be unambiguously
 * matched to a known UUID (or when the store has no cuisines and catalog options
 * are loaded), so existing associations are never silently wiped.
 */
export function resolveStoreCuisineSelection(
  store: OwnerStore,
  availableCuisines: OwnerCuisineOption[],
): StoreCuisineResolution {
  if (availableCuisines.length === 0) {
    const directIds = store.cuisines
      .map((item) => item.id)
      .filter((id): id is string => isUuid(id));
    return {
      ids: Array.from(new Set(directIds)),
      editable: false,
    };
  }

  if (store.cuisines.length === 0) {
    return { ids: [], editable: true };
  }

  const resolved: string[] = [];
  for (const cuisine of store.cuisines) {
    if (cuisine.id && isUuid(cuisine.id)) {
      resolved.push(cuisine.id);
      continue;
    }

    const targetAr = normalizeLabel(cuisine.nameAr);
    const targetEn = normalizeLabel(cuisine.nameEn);
    const matches = availableCuisines.filter((option) => {
      const arMatch = targetAr !== '' && normalizeLabel(option.nameAr) === targetAr;
      const enMatch = targetEn !== '' && normalizeLabel(option.nameEn) === targetEn;
      return arMatch || enMatch;
    });

    if (matches.length !== 1) {
      return { ids: [], editable: false };
    }
    resolved.push(matches[0].id);
  }

  return {
    ids: Array.from(new Set(resolved)),
    editable: true,
  };
}

function toPriceLevelString(value: number | null): '1' | '2' | '3' {
  if (value === 1 || value === 2 || value === 3) {
    return String(value) as '1' | '2' | '3';
  }
  return '2';
}

export function createStoreFormValues(
  store: OwnerStore,
  mainCategories: OwnerMainCategory[] = [],
  cuisines: OwnerCuisineOption[] = [],
): StoreFormValues {
  const cuisineSelection = resolveStoreCuisineSelection(store, cuisines);
  const hasSavedCoords = isValidCoordinates(store.latitude, store.longitude);

  return {
    nameAr: store.nameAr,
    nameEn: store.nameEn,
    phoneNumber: store.phoneNumber ?? '',
    address: store.address ?? '',
    iconUrl: store.iconUrl ?? '',
    descriptionAr: store.descriptionAr ?? '',
    descriptionEn: store.descriptionEn ?? '',
    mainCategoryId: resolveMainCategoryId(store, mainCategories),
    openTime: toTimeInputValue(store.openTime),
    closeTime: toTimeInputValue(store.closeTime),
    priceLevel: toPriceLevelString(store.priceLevel),
    deliveryTimeMinutes:
      store.deliveryTimeMinutes !== null ? String(store.deliveryTimeMinutes) : '',
    deliveryFee: store.deliveryFee !== null ? String(store.deliveryFee) : '',
    latitude: hasSavedCoords ? store.latitude : null,
    longitude: hasSavedCoords ? store.longitude : null,
    locationSource: hasSavedCoords ? 'saved' : null,
    cuisineIds: cuisineSelection.ids,
  };
}

export function validateStoreForm(values: StoreFormValues): StoreFormErrors {
  const errors: StoreFormErrors = {};

  const nameAr = values.nameAr.trim();
  if (!nameAr) {
    errors.nameAr = 'nameArRequired';
  } else if (nameAr.length > STORE_LIMITS.maxNameLength) {
    errors.nameAr = 'nameArMaxLength';
  }

  const nameEn = values.nameEn.trim();
  if (!nameEn) {
    errors.nameEn = 'nameEnRequired';
  } else if (nameEn.length > STORE_LIMITS.maxNameLength) {
    errors.nameEn = 'nameEnMaxLength';
  }

  const phone = values.phoneNumber.trim();
  if (!phone) {
    errors.phoneNumber = 'phoneRequired';
  } else if (!PHONE_PATTERN.test(phone)) {
    errors.phoneNumber = 'phoneInvalid';
  }

  const address = values.address.trim();
  if (!address) {
    errors.address = 'addressRequired';
  } else if (address.length > STORE_LIMITS.maxAddressLength) {
    errors.address = 'addressMaxLength';
  }

  if (values.descriptionAr.trim().length > STORE_LIMITS.maxDescriptionLength) {
    errors.descriptionAr = 'descriptionArMaxLength';
  }
  if (values.descriptionEn.trim().length > STORE_LIMITS.maxDescriptionLength) {
    errors.descriptionEn = 'descriptionEnMaxLength';
  }

  if (values.openTime.trim() && !TIME_INPUT_PATTERN.test(values.openTime.trim())) {
    errors.openTime = 'openTimeInvalid';
  }
  if (values.closeTime.trim() && !TIME_INPUT_PATTERN.test(values.closeTime.trim())) {
    errors.closeTime = 'closeTimeInvalid';
  }

  if (values.priceLevel !== '1' && values.priceLevel !== '2' && values.priceLevel !== '3') {
    errors.priceLevel = 'priceLevelInvalid';
  }

  const deliveryTime = values.deliveryTimeMinutes.trim();
  if (deliveryTime !== '') {
    const parsed = Number(deliveryTime);
    if (
      !Number.isInteger(parsed) ||
      parsed < STORE_LIMITS.minDeliveryTimeMinutes ||
      parsed > STORE_LIMITS.maxDeliveryTimeMinutes
    ) {
      errors.deliveryTimeMinutes = 'deliveryTimeInvalid';
    }
  }

  const deliveryFee = values.deliveryFee.trim();
  if (deliveryFee !== '') {
    const parsed = Number(deliveryFee);
    if (
      !Number.isFinite(parsed) ||
      parsed < STORE_LIMITS.minDeliveryFee ||
      parsed > STORE_LIMITS.maxDeliveryFee
    ) {
      errors.deliveryFee = 'deliveryFeeInvalid';
    }
  }

  return errors;
}

export function isStoreFormDirty(current: StoreFormValues, baseline: StoreFormValues): boolean {
  if (
    current.nameAr !== baseline.nameAr ||
    current.nameEn !== baseline.nameEn ||
    current.phoneNumber !== baseline.phoneNumber ||
    current.address !== baseline.address ||
    current.iconUrl !== baseline.iconUrl ||
    current.descriptionAr !== baseline.descriptionAr ||
    current.descriptionEn !== baseline.descriptionEn ||
    current.mainCategoryId !== baseline.mainCategoryId ||
    current.openTime !== baseline.openTime ||
    current.closeTime !== baseline.closeTime ||
    current.priceLevel !== baseline.priceLevel ||
    current.deliveryTimeMinutes !== baseline.deliveryTimeMinutes ||
    current.deliveryFee !== baseline.deliveryFee ||
    current.latitude !== baseline.latitude ||
    current.longitude !== baseline.longitude ||
    current.locationSource !== baseline.locationSource
  ) {
    return true;
  }

  const a = [...current.cuisineIds].sort();
  const b = [...baseline.cuisineIds].sort();
  return a.length !== b.length || a.some((id, idx) => id !== b[idx]);
}

export interface BuildStoreUpdateOptions {
  cuisinesEditable: boolean;
  cuisinesDirty: boolean;
}

/**
 * Explicitly constructs the verified OwnerStoreUpdateRequest payload.
 * - Never spreads the Store response object.
 * - Never includes ownerId, ownerEmail, ownerPassword, or isActive.
 * - Preserves existing coordinates verbatim (never replaces with 0,0).
 * - Preserves existing cuisines and image URLs when not editable (never sends []).
 */
export function buildOwnerStoreUpdatePayload(
  store: OwnerStore,
  values: StoreFormValues,
  options: BuildStoreUpdateOptions,
): OwnerStoreUpdateRequest {
  const iconCandidate = values.iconUrl.trim();
  const resolvedIconUrl = iconCandidate || store.iconUrl || null;

  const resolvedMainCategoryId = isUuid(values.mainCategoryId)
    ? values.mainCategoryId.trim()
    : store.mainCategoryId;

  const deliveryTimeText = values.deliveryTimeMinutes.trim();
  const deliveryTimeMinutes = deliveryTimeText === '' ? null : Number(deliveryTimeText);

  const deliveryFeeText = values.deliveryFee.trim();
  const deliveryFee = deliveryFeeText === '' ? null : Number(deliveryFeeText);

  let cuisineIds: string[] | null = null;
  if (options.cuisinesEditable && options.cuisinesDirty) {
    cuisineIds = Array.from(new Set(values.cuisineIds.filter((id) => isUuid(id))));
  } else {
    const existingIds = store.cuisines
      .map((item) => item.id)
      .filter((id): id is string => isUuid(id));
    if (existingIds.length > 0 && existingIds.length === store.cuisines.length) {
      cuisineIds = Array.from(new Set(existingIds));
    } else {
      // Null instructs the backend to keep existing stored cuisines without clearing them.
      cuisineIds = null;
    }
  }

  // Gallery management is not supported in Phase 1; preserve existing image URLs
  // or send null so stored gallery images are never unintentionally cleared.
  const imageUrls = store.images.length > 0 ? [...store.images] : null;

  const hasDraftCoords =
    values.locationSource !== null && isValidCoordinates(values.latitude, values.longitude);
  const resolvedLatitude = hasDraftCoords ? values.latitude : store.latitude;
  const resolvedLongitude = hasDraftCoords ? values.longitude : store.longitude;

  return {
    nameAr: values.nameAr.trim(),
    nameEn: values.nameEn.trim(),
    phoneNumber: values.phoneNumber.trim(),
    address: values.address.trim(),
    iconUrl: resolvedIconUrl,
    descriptionAr: values.descriptionAr.trim(),
    descriptionEn: values.descriptionEn.trim(),
    mainCategoryId: resolvedMainCategoryId,
    openTime: toApiTimeValue(values.openTime),
    closeTime: toApiTimeValue(values.closeTime),
    priceLevel: Number(values.priceLevel) as PriceLevel,
    deliveryTimeMinutes,
    deliveryFee,
    latitude: resolvedLatitude,
    longitude: resolvedLongitude,
    cuisineIds,
    imageUrls,
  };
}
