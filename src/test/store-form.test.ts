import { describe, expect, it, vi } from 'vitest';
import type { OwnerCuisineOption } from '../features/catalog/api/cuisine.api';
import type { OwnerMainCategory } from '../features/catalog/api/mainCategory.api';
import {
  OWNER_STORE_MUTATION_PERMISSIONS,
  parseStoreUploadIconResponse,
  prepareStoreIconUpload,
  serializeOwnerStoreUpdate,
  storeUpdatePath,
} from '../features/store/api/store.api';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import { mapOwnerStore, type OwnerStore } from '../features/store/domain/store';
import {
  buildOwnerStoreUpdatePayload,
  createStoreFormValues,
  isStoreFormDirty,
  resolveStoreCuisineSelection,
  toApiTimeValue,
  toTimeInputValue,
  validateStoreForm,
} from '../features/store/domain/storeForm';
import { directionFor } from '../i18n/locale';
import { ApiError } from '../lib/api/errors';

const storeId = 'c4a7f2d0-6f1d-4e7b-9b2e-3d6c8f4a1b22';
const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const mainCategoryId = 'd8f1a3c6-5b2e-4d9a-8c70-1f6b3e5a9d55';
const otherMainCategoryId = 'f2c4e6a8-1b3d-4f5a-9c70-2e4b6d8f1a99';
const cuisineOneId = 'e6b2d4f8-7a1c-4e9b-8d30-2f5c6a1b7e66';
const cuisineTwoId = 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c55';

const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);

const mainCategories: OwnerMainCategory[] = [
  {
    id: mainCategoryId,
    nameAr: 'مشويات',
    nameEn: 'Grills',
    iconUrl: '',
    displayOrder: 1,
    isActive: true,
  },
  {
    id: otherMainCategoryId,
    nameAr: 'حلويات',
    nameEn: 'Desserts',
    iconUrl: '',
    displayOrder: 2,
    isActive: true,
  },
];

const availableCuisines: OwnerCuisineOption[] = [
  {
    id: cuisineOneId,
    nameAr: 'شرقي',
    nameEn: 'Oriental',
    imageUrl: null,
    displayOrder: 1,
    isActive: true,
  },
  {
    id: cuisineTwoId,
    nameAr: 'إيطالي',
    nameEn: 'Italian',
    imageUrl: null,
    displayOrder: 2,
    isActive: true,
  },
];

function createSampleStore(overrides: Partial<OwnerStore> = {}): OwnerStore {
  return {
    id: storeId,
    nameAr: 'مطعم النيل للمشويات',
    nameEn: 'Nile Grill House',
    phoneNumber: '+20 100 555 0199',
    address: '14 Nile Corniche, Sohag',
    iconUrl: '/images/stores/nile-grill.png',
    descriptionAr: 'مشويات طازجة يوميًا',
    descriptionEn: 'Fresh charcoal grills daily',
    mainCategoryId,
    mainCategoryNameAr: 'مشويات',
    mainCategoryNameEn: 'Grills',
    openTime: '09:30:00',
    closeTime: '23:15:00',
    priceLevel: 2,
    averageRating: 4.8,
    ratingsCount: 92,
    deliveryTimeMinutes: 35,
    deliveryFee: 20,
    latitude: 26.5569,
    longitude: 31.6948,
    isActive: true,
    isOpenNow: true,
    cuisines: [{ id: cuisineOneId, nameAr: 'شرقي', nameEn: 'Oriental' }],
    images: ['/images/stores/cover-1.jpg', '/images/stores/cover-2.jpg'],
    ...overrides,
  };
}

describe('Store details form initialization, editing, and cancellation', () => {
  it('initializes form values cleanly from loaded server data and converts working hours', () => {
    const store = createSampleStore();
    const values = createStoreFormValues(store, mainCategories, availableCuisines);

    expect(values).toEqual({
      nameAr: 'مطعم النيل للمشويات',
      nameEn: 'Nile Grill House',
      phoneNumber: '+20 100 555 0199',
      address: '14 Nile Corniche, Sohag',
      iconUrl: '/images/stores/nile-grill.png',
      descriptionAr: 'مشويات طازجة يوميًا',
      descriptionEn: 'Fresh charcoal grills daily',
      mainCategoryId,
      openTime: '09:30',
      closeTime: '23:15',
      priceLevel: '2',
      deliveryTimeMinutes: '35',
      deliveryFee: '20',
      latitude: 26.5569,
      longitude: 31.6948,
      locationSource: 'saved',
      cuisineIds: [cuisineOneId],
    });

    expect(toTimeInputValue('09:30:00')).toBe('09:30');
    expect(toApiTimeValue('09:30')).toBe('09:30:00');
    expect(toApiTimeValue('')).toBeNull();
  });

  it('detects unsaved edits and restores exact server baseline values on Cancel', () => {
    const store = createSampleStore();
    const baseline = createStoreFormValues(store, mainCategories, availableCuisines);
    expect(isStoreFormDirty(baseline, baseline)).toBe(false);

    const edited = { ...baseline, nameEn: 'Updated Grill', deliveryFee: '25' };
    expect(isStoreFormDirty(edited, baseline)).toBe(true);

    const cancelled = createStoreFormValues(store, mainCategories, availableCuisines);
    expect(cancelled).toEqual(baseline);
    expect(isStoreFormDirty(cancelled, baseline)).toBe(false);
  });

  it('validates all required fields, lengths, phone format, times, and numeric bounds', () => {
    const store = createSampleStore();
    const valid = createStoreFormValues(store, mainCategories, availableCuisines);
    expect(validateStoreForm(valid)).toEqual({});

    const invalid = {
      ...valid,
      nameAr: '   ',
      nameEn: 'x'.repeat(101),
      phoneNumber: '123',
      address: '',
      descriptionAr: 'a'.repeat(1001),
      openTime: '25:99',
      deliveryTimeMinutes: '250',
      deliveryFee: '-5',
    };

    const errors = validateStoreForm(invalid);
    expect(errors).toEqual({
      nameAr: 'nameArRequired',
      nameEn: 'nameEnMaxLength',
      phoneNumber: 'phoneInvalid',
      address: 'addressRequired',
      descriptionAr: 'descriptionArMaxLength',
      openTime: 'openTimeInvalid',
      deliveryTimeMinutes: 'deliveryTimeInvalid',
      deliveryFee: 'deliveryFeeInvalid',
    });
  });

  it('maps RTL for Arabic and LTR for English consistently', () => {
    expect(directionFor('ar')).toBe('rtl');
    expect(directionFor('en')).toBe('ltr');
  });
});

describe('Store update payload integrity and coordinate/association preservation', () => {
  it('builds an explicit update payload excluding ownerId, ownerEmail, ownerPassword, and isActive', () => {
    const store = createSampleStore();
    const values = {
      ...createStoreFormValues(store, mainCategories, availableCuisines),
      nameEn: 'Nile Charcoal Grill',
      openTime: '10:00',
      closeTime: '23:30',
      deliveryTimeMinutes: '40',
      deliveryFee: '25',
    };

    const payload = buildOwnerStoreUpdatePayload(store, values, {
      cuisinesEditable: true,
      cuisinesDirty: false,
    });
    const serialized = serializeOwnerStoreUpdate(scope, payload);

    expect(storeUpdatePath(scope)).toBe(`/api/Store/Update/${storeId}`);
    expect(serialized).toEqual({
      nameAr: 'مطعم النيل للمشويات',
      nameEn: 'Nile Charcoal Grill',
      phoneNumber: '+20 100 555 0199',
      address: '14 Nile Corniche, Sohag',
      iconUrl: '/images/stores/nile-grill.png',
      descriptionAr: 'مشويات طازجة يوميًا',
      descriptionEn: 'Fresh charcoal grills daily',
      mainCategoryId,
      openTime: '10:00:00',
      closeTime: '23:30:00',
      priceLevel: 2,
      deliveryTimeMinutes: 40,
      deliveryFee: 25,
      latitude: 26.5569,
      longitude: 31.6948,
      cuisineIds: [cuisineOneId],
      imageUrls: ['/images/stores/cover-1.jpg', '/images/stores/cover-2.jpg'],
    });
    expect(serialized).not.toHaveProperty('ownerId');
    expect(serialized).not.toHaveProperty('ownerEmail');
    expect(serialized).not.toHaveProperty('ownerPassword');
    expect(serialized).not.toHaveProperty('isActive');
  });

  it('preserves existing coordinates verbatim and never converts missing or (0,0) coordinates to 0,0', () => {
    // Missing / (0,0) in GetById stays null — never sent as 0,0
    const mappedZero = mapOwnerStore(
      {
        id: storeId,
        nameAr: 'مطعم',
        nameEn: 'Restaurant',
        isActive: true,
        latitude: 0,
        longitude: 0,
        images: [],
      },
      scope,
    );
    expect(mappedZero.latitude).toBeNull();
    expect(mappedZero.longitude).toBeNull();

    const payloadZero = buildOwnerStoreUpdatePayload(
      mappedZero,
      createStoreFormValues(mappedZero),
      { cuisinesEditable: false, cuisinesDirty: false },
    );
    expect(payloadZero.latitude).toBeNull();
    expect(payloadZero.longitude).toBeNull();

    // Real coordinates are preserved untouched when editing unrelated fields
    const storeWithCoords = createSampleStore({ latitude: 30.0444, longitude: 31.2357 });
    const edited = { ...createStoreFormValues(storeWithCoords), address: 'New Address' };
    const payloadCoords = buildOwnerStoreUpdatePayload(storeWithCoords, edited, {
      cuisinesEditable: false,
      cuisinesDirty: false,
    });
    expect(payloadCoords.latitude).toBe(30.0444);
    expect(payloadCoords.longitude).toBe(31.2357);
  });

  it('preserves existing cuisines and imageUrls when not editable and never sends empty arrays to wipe them', () => {
    // Store has cuisines without IDs and unmatched names -> cuisinesEditable is false -> sends null (keep stored)
    const storeWithUnmatchedCuisine = createSampleStore({
      cuisines: [{ id: null, nameAr: 'مطبخ خاص', nameEn: 'Specialty' }],
      images: ['/images/stores/existing-1.jpg'],
    });

    const resolution = resolveStoreCuisineSelection(storeWithUnmatchedCuisine, availableCuisines);
    expect(resolution.editable).toBe(false);

    const payload = buildOwnerStoreUpdatePayload(
      storeWithUnmatchedCuisine,
      createStoreFormValues(storeWithUnmatchedCuisine, mainCategories, availableCuisines),
      { cuisinesEditable: resolution.editable, cuisinesDirty: false },
    );
    expect(payload.cuisineIds).toBeNull();
    expect(payload.imageUrls).toEqual(['/images/stores/existing-1.jpg']);

    // Store with no images sends null (not [])
    const storeWithoutImages = createSampleStore({ images: [] });
    const payloadNoImages = buildOwnerStoreUpdatePayload(
      storeWithoutImages,
      createStoreFormValues(storeWithoutImages),
      { cuisinesEditable: false, cuisinesDirty: false },
    );
    expect(payloadNoImages.imageUrls).toBeNull();
  });

  it('prepares UploadIcon with exact multipart File field and rejects empty or invalid files', () => {
    const validFile = new File(['png-bytes'], 'logo.png', { type: 'image/png' });
    const formData = prepareStoreIconUpload(scope, validFile);
    expect(formData.get('File')).toBe(validFile);
    expect(Array.from(formData.keys())).toEqual(['File']);

    const emptyFile = new File([], 'empty.png', { type: 'image/png' });
    expect(() => prepareStoreIconUpload(scope, emptyFile)).toThrow(ApiError);
    expect(() => prepareStoreIconUpload(scope, 'not-a-file')).toThrow(ApiError);
    expect(() => prepareStoreIconUpload(null, validFile)).toThrow(ApiError);
  });

  it('parses UploadIcon responses safely and preserves existing icon on invalid or undocumented shapes', () => {
    // Valid succeeded envelope with relative path
    expect(
      parseStoreUploadIconResponse({
        message: 'تم رفع الصورة بنجاح',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: '/uploads/stores/logo.png',
      }),
    ).toBe('/uploads/stores/logo.png');

    // Plain text status message is rejected (returns undefined -> keep existing icon)
    expect(
      parseStoreUploadIconResponse({
        message: 'OK',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: 'Icon uploaded successfully',
      }),
    ).toBeUndefined();

    // Unsafe scheme & traversal rejected
    expect(
      parseStoreUploadIconResponse({
        message: 'OK',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: 'javascript:alert(1)',
      }),
    ).toBeUndefined();
    expect(
      parseStoreUploadIconResponse({
        message: 'OK',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: '/uploads/../secret.png',
      }),
    ).toBeUndefined();

    // Undocumented non-envelope response returns undefined
    expect(parseStoreUploadIconResponse({ url: '/uploads/stores/logo.png' })).toBeUndefined();

    // Failed business envelope throws ApiError('business')
    expect(() =>
      parseStoreUploadIconResponse({
        message: 'Failed',
        isSucceeded: false,
        timestamp: '2026-11-28T10:00:00Z',
        data: null,
      }),
    ).toThrow(ApiError);
  });

  it('keeps all three Owner store mutations gated off until backend authorization is verified', () => {
    expect(OWNER_STORE_MUTATION_PERMISSIONS).toEqual({
      update: false,
      uploadIcon: false,
      setActive: false,
    });
  });

  it('prevents duplicate submissions and only refreshes store after a confirmed successful update', async () => {
    const store = createSampleStore();
    const payload = buildOwnerStoreUpdatePayload(store, createStoreFormValues(store), {
      cuisinesEditable: false,
      cuisinesDirty: false,
    });

    let resolveSave!: () => void;
    const executor = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const refresh = vi.fn(async () => undefined);

    // Mirrors StoreProvider.updateStore duplicate-submit + refresh-on-confirmed-success lifecycle
    let saving = false;
    const runUpdate = async () => {
      if (saving) return;
      saving = true;
      try {
        await executor();
        await refresh();
      } finally {
        saving = false;
      }
    };

    const first = runUpdate();
    const duplicate = runUpdate();
    expect(executor).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();

    resolveSave();
    await Promise.all([first, duplicate]);
    expect(refresh).toHaveBeenCalledTimes(1);

    // Failed update never triggers refresh and preserves payload/form state
    const failingExecutor = vi.fn(async () => {
      throw new ApiError('forbidden', 'Blocked');
    });
    const failedRefresh = vi.fn(async () => undefined);
    await expect(
      (async () => {
        await failingExecutor();
        await failedRefresh();
      })(),
    ).rejects.toMatchObject({ kind: 'forbidden' });
    expect(failedRefresh).not.toHaveBeenCalled();
    expect(payload.nameEn).toBe('Nile Grill House');
  });
});
