import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMenuItem,
  getMenuItemsByCategory,
  MENU_ITEM_MUTATION_PERMISSIONS,
  serializeSaveMenuItemRequest,
  setMenuItemActive,
  updateMenuItem,
  uploadMenuItemIcon,
} from '../features/menuItems/api/menuItem.api';
import {
  createMenuItemFormValues,
  toMenuItemInput,
  validateMenuItemForm,
} from '../features/menuItems/domain/menuItemForm';
import type { MenuCategoryData } from '../features/menuCategories/api/menuCategory.types';
import { createOwnerStoreScopeFromSession } from '../features/store/domain/ownership';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';

const fetchMock = vi.fn();

const ownerStoreId = 'c4a7f2d0-6f1d-4e7b-9b2e-3d6c8f4a1b22';
const foreignStoreId = 'd8f1a3c6-5b2e-4d9a-8c70-1f6b3e5a9d55';
const categoryId = 'a2d9e1f4-3b6c-4f8a-9d10-5e7b2c4a6f33';
const otherCategoryId = 'b3e8f2a5-4c7d-4e9b-8a20-6f8c3d5b7e44';
const itemId = 'e5f6a7b8-1c2d-4e3f-9a0b-123456789abc';

const scope = createOwnerStoreScopeFromSession({
  token: 'owner-jwt',
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  storeId: ownerStoreId,
  user: {
    userId: '11111111-1111-4111-8111-111111111111',
    userName: 'Owner',
    role: 'Owner' as unknown as 'SuperAdmin',
  },
});

const ownerCategory: MenuCategoryData = {
  id: categoryId,
  storeId: ownerStoreId,
  nameAr: 'مشويات',
  nameEn: 'Grills',
  imageUrl: null,
  displayOrder: 1,
  isActive: true,
  itemsCount: 2,
};

const foreignCategory: MenuCategoryData = {
  ...ownerCategory,
  id: otherCategoryId,
  storeId: foreignStoreId,
};

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

afterEach(() => {
  resetApiAuth();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('MenuItem API client & authorization guards', () => {
  it('fetches items strictly for an Owner-owned category and parses nested weight, options, and addons', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-jwt' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'Success',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: [
          {
            id: itemId,
            menuCategoryId: categoryId,
            menuCategoryNameAr: 'مشويات',
            menuCategoryNameEn: 'Grills',
            nameAr: 'كباب مشوي',
            nameEn: 'Grilled Kebab',
            descriptionAr: 'لحم طازج على الفحم',
            descriptionEn: 'Fresh charcoal grilled meat',
            price: 220,
            compareAtPrice: 250,
            imageUrl: 'https://cdn.example.com/kebab.jpg',
            isSoldByWeight: true,
            weight: { min: 0.25, max: 5, step: 0.25 },
            isActive: true,
            options: [
              { id: 'opt-1', nameAr: 'حار', nameEn: 'Spicy', price: 10 },
            ],
            addons: [
              { id: 'add-1', nameAr: 'طحينة', nameEn: 'Tahini', price: 15, imageUrl: null },
            ],
          },
        ],
      }),
    );

    const items = await getMenuItemsByCategory(scope, ownerCategory);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(`/api/MenuItem/GetByCategory/${categoryId}`);
    expect(items).toHaveLength(1);
    expect(items[0].nameEn).toBe('Grilled Kebab');
    expect(items[0].weight).toEqual({ min: 0.25, max: 5, step: 0.25 });
    expect(items[0].options).toHaveLength(1);
    expect(items[0].addons).toHaveLength(1);
  });

  it('rejects reading or creating items for a category belonging to another store without network calls', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-jwt' });

    await expect(getMenuItemsByCategory(scope, foreignCategory)).rejects.toMatchObject({
      kind: 'ownership-unverified',
    });

    await expect(
      createMenuItem(scope, foreignCategory, {
        nameAr: 'صنف',
        nameEn: 'Item',
        descriptionAr: null,
        descriptionEn: null,
        price: 50,
        compareAtPrice: null,
        imageUrl: null,
        isSoldByWeight: false,
        weightMin: null,
        weightMax: null,
        weightStep: null,
        isActive: true,
        options: [],
        addons: [],
      }),
    ).rejects.toMatchObject({ kind: 'ownership-unverified' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects GetByCategory response if an item belongs to a different category', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-jwt' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'Success',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: [
          {
            id: itemId,
            menuCategoryId: otherCategoryId,
            nameAr: 'صنف آخر',
            nameEn: 'Foreign Item',
            price: 100,
            isSoldByWeight: false,
            isActive: true,
            options: [],
            addons: [],
          },
        ],
      }),
    );

    await expect(getMenuItemsByCategory(scope, ownerCategory)).rejects.toMatchObject({
      kind: 'ownership-unverified',
    });
  });

  it('serializes exact SaveMenuItemRequest contract and posts to POST /api/MenuItem/Create', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-jwt' });

    fetchMock.mockResolvedValueOnce(
      response({ message: 'Created', isSucceeded: true, timestamp: '2026-11-28T10:00:00Z', data: null }),
    );

    const input = {
      nameAr: 'كفتة مشوية',
      nameEn: 'Grilled Kofta',
      descriptionAr: 'كفتة لحم بقري',
      descriptionEn: 'Beef kofta',
      price: 180,
      compareAtPrice: 200,
      imageUrl: 'https://cdn.example.com/kofta.jpg',
      isSoldByWeight: true,
      weightMin: 0.25,
      weightMax: 3,
      weightStep: 0.25,
      isActive: true,
      options: [{ nameAr: 'وسط', nameEn: 'Medium', price: 0 }],
      addons: [{ nameAr: 'سلطة', nameEn: 'Salad', price: 20, imageUrl: null }],
    };

    const payload = serializeSaveMenuItemRequest(scope, ownerCategory, input);
    expect(Object.keys(payload).sort()).toEqual([
      'addons',
      'compareAtPrice',
      'descriptionAr',
      'descriptionEn',
      'imageUrl',
      'isActive',
      'isSoldByWeight',
      'menuCategoryId',
      'nameAr',
      'nameEn',
      'options',
      'price',
      'weightMax',
      'weightMin',
      'weightStep',
    ]);

    await createMenuItem(scope, ownerCategory, input);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/MenuItem/Create');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(payload);
  });

  it('surfaces business errors ({ isSucceeded: false }) on Create instead of false success', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-jwt' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'غير مصرح: هذا المحل ليس ملكك',
        isSucceeded: false,
        timestamp: '2026-11-28T10:00:00Z',
        data: null,
      }),
    );

    await expect(
      createMenuItem(scope, ownerCategory, {
        nameAr: 'كفتة',
        nameEn: 'Kofta',
        descriptionAr: null,
        descriptionEn: null,
        price: 120,
        compareAtPrice: null,
        imageUrl: null,
        isSoldByWeight: false,
        weightMin: null,
        weightMax: null,
        weightStep: null,
        isActive: true,
        options: [],
        addons: [],
      }),
    ).rejects.toMatchObject({ kind: 'business' });
  });

  it('keeps unverified MenuItem mutations (Update, SetActive, UploadIcon) blocked with zero network requests', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-jwt' });

    expect(MENU_ITEM_MUTATION_PERMISSIONS).toEqual({
      create: true,
      update: false,
      setActive: false,
      uploadIcon: false,
    });

    const validInput = {
      nameAr: 'كفتة',
      nameEn: 'Kofta',
      descriptionAr: null,
      descriptionEn: null,
      price: 120,
      compareAtPrice: null,
      imageUrl: null,
      isSoldByWeight: false,
      weightMin: null,
      weightMax: null,
      weightStep: null,
      isActive: true,
      options: [],
      addons: [],
    };

    await expect(updateMenuItem(scope, ownerCategory, itemId, validInput)).rejects.toMatchObject({
      kind: 'forbidden',
    });
    await expect(setMenuItemActive(scope, ownerCategory, itemId, false)).rejects.toMatchObject({
      kind: 'forbidden',
    });
    const file = new File(['abc'], 'item.png', { type: 'image/png' });
    await expect(uploadMenuItemIcon(scope, file)).rejects.toMatchObject({ kind: 'forbidden' });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('MenuItem form validation & serialization', () => {
  it('validates names, price, weight bounds, options, and addons cleanly', () => {
    const empty = createMenuItemFormValues(null);
    const errors = validateMenuItemForm(empty);
    expect(errors.nameAr).toBe('nameArRequired');
    expect(errors.nameEn).toBe('nameEnRequired');
    expect(errors.price).toBe('priceInvalid');

    const weightInvalid = validateMenuItemForm({
      ...empty,
      nameAr: 'لحم',
      nameEn: 'Beef',
      price: '350',
      isSoldByWeight: true,
      weightMin: '2',
      weightMax: '1',
      weightStep: '0',
    });
    expect(weightInvalid.weightMax).toBe('weightMaxInvalid');
    expect(weightInvalid.weightStep).toBe('weightStepInvalid');

    const valid = {
      ...empty,
      nameAr: 'كباب',
      nameEn: 'Kebab',
      price: '200',
      compareAtPrice: '180', // Allowed without assuming discount semantics
      isSoldByWeight: false,
      weightMin: '1', // Ignored & nulled when isSoldByWeight is false
      weightMax: '5',
      weightStep: '0.5',
      options: [{ key: '1', nameAr: 'عادي', nameEn: 'Regular', price: '0' }],
      addons: [{ key: '2', nameAr: 'خبز', nameEn: 'Bread', price: '10', imageUrl: '' }],
    };
    expect(validateMenuItemForm(valid)).toEqual({});
    const mapped = toMenuItemInput(valid);
    expect(mapped.weightMin).toBeNull();
    expect(mapped.weightMax).toBeNull();
    expect(mapped.weightStep).toBeNull();
    expect(mapped.options).toEqual([{ nameAr: 'عادي', nameEn: 'Regular', price: 0 }]);
    expect(mapped.addons).toEqual([{ nameAr: 'خبز', nameEn: 'Bread', price: 10, imageUrl: null }]);
  });
});
