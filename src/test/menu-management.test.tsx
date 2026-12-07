import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastContext } from '../components/feedback/ToastContext';
import { CategoryCard } from '../features/categories/CategoryCard';
import type { MenuCategoryData } from '../features/menuCategories/api/menuCategory.types';
import { getMenuItemsByCategory } from '../features/menuItems/api/menuItem.api';
import type { MenuItemData } from '../features/menuItems/api/menuItem.types';
import { MenuItemCard } from '../features/menuItems/ui/MenuItemCard';
import { MenuItemFormDialog } from '../features/menuItems/ui/MenuItemFormDialog';
import { createOwnerStoreScopeFromSession } from '../features/store/domain/ownership';
import { ar } from '../i18n/ar';
import { I18nContext } from '../i18n/context';
import { en, type TranslationKey } from '../i18n/en';
import type { Locale } from '../i18n/locale';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { ScopedRequestRunner } from '../lib/scopedRequest';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

function renderWithI18n(node: ReactNode, locale: Locale = 'ar'): string {
  const dict = locale === 'ar' ? ar : en;
  const t = (key: TranslationKey, params?: Record<string, string | number>) => {
    let text = dict[key];
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(`{${k}}`, String(v));
      }
    }
    return text;
  };

  return renderToStaticMarkup(
    createElement(
      I18nContext.Provider,
      {
        value: {
          locale,
          dir: locale === 'ar' ? 'rtl' : 'ltr',
          setLocale: () => undefined,
          toggleLocale: () => undefined,
          t,
        },
      },
      createElement(
        ToastContext.Provider,
        { value: { toast: () => undefined, dismiss: () => undefined } },
        node,
      ),
    ),
  );
}

const ownerStoreA = 'c4a7f2d0-6f1d-4e7b-9b2e-3d6c8f4a1b22';
const ownerStoreB = 'd8f1a3c6-5b2e-4d9a-8c70-1f6b3e5a9d55';
const cat1Id = 'a2d9e1f4-3b6c-4f8a-9d10-5e7b2c4a6f33';
const cat2Id = 'b3e8f2a5-4c7d-4e9b-8a20-6f8c3d5b7e44';
const item1Id = 'e5f6a7b8-1c2d-4e3f-9a0b-123456789abc';
const item2Id = 'f6a7b8c9-2d3e-4f5a-8b1c-23456789abcd';

const scopeA = createOwnerStoreScopeFromSession({
  token: 'owner-a-jwt',
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  storeId: ownerStoreA,
  user: {
    userId: '11111111-1111-4111-8111-111111111111',
    userName: 'Owner A',
    role: 'Owner' as unknown as 'SuperAdmin',
  },
});

const scopeB = createOwnerStoreScopeFromSession({
  token: 'owner-b-jwt',
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  storeId: ownerStoreB,
  user: {
    userId: '22222222-2222-4222-8222-222222222222',
    userName: 'Owner B',
    role: 'Owner' as unknown as 'SuperAdmin',
  },
});

const cat1: MenuCategoryData = {
  id: cat1Id,
  storeId: ownerStoreA,
  nameAr: 'مشويات',
  nameEn: 'Grills',
  imageUrl: null,
  displayOrder: 1,
  isActive: true,
  itemsCount: 1,
};

const cat2: MenuCategoryData = {
  id: cat2Id,
  storeId: ownerStoreA,
  nameAr: 'مشروبات',
  nameEn: 'Drinks',
  imageUrl: null,
  displayOrder: 2,
  isActive: true,
  itemsCount: 1,
};

const sampleItem: MenuItemData = {
  id: item1Id,
  menuCategoryId: cat1Id,
  menuCategoryNameAr: 'مشويات',
  menuCategoryNameEn: 'Grills',
  nameAr: 'كباب فحم',
  nameEn: 'Charcoal Kebab',
  descriptionAr: 'كباب لحم طازج على الفحم',
  descriptionEn: 'Fresh charcoal grilled kebab',
  price: 240,
  compareAtPrice: 280,
  imageUrl: 'https://cdn.example.com/kebab.jpg',
  isSoldByWeight: true,
  weight: { min: 0.25, max: 4, step: 0.25 },
  isActive: true,
  options: [{ id: 'opt-uuid-hidden', nameAr: 'حار', nameEn: 'Spicy', price: 5 }],
  addons: [
    {
      id: 'addon-uuid-hidden',
      nameAr: 'سلطة طحينة',
      nameEn: 'Tahini Salad',
      price: 15,
      imageUrl: null,
    },
  ],
};

const fetchMock = vi.fn();

afterEach(() => {
  resetApiAuth();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('Menu UI rendering, security hygiene, and RTL/LTR localization', () => {
  it('renders CategoryCard selection state without exposing internal UUIDs or Delete controls', () => {
    const html = renderWithI18n(
      createElement(CategoryCard, {
        category: cat1,
        tone: 0,
        disabled: false,
        selected: true,
        onSelect: () => undefined,
        onToggleActive: () => undefined,
        onEdit: () => undefined,
      }),
      'ar',
    );

    expect(html).toContain('مشويات');
    expect(html).toContain('Grills');
    expect(html).toContain('data-selected="true"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain(cat1Id);
    expect(html).not.toContain(ownerStoreA);
    expect(html.toLowerCase()).not.toContain('delete');
  });

  it('renders MenuItemCard with neutral compareAtPrice, weight summary, options/addons counts, locked SetActive, and zero UUIDs', () => {
    const htmlEn = renderWithI18n(
      createElement(MenuItemCard, {
        item: sampleItem,
        onEdit: () => undefined,
      }),
      'en',
    );

    expect(htmlEn).toContain('Charcoal Kebab');
    expect(htmlEn).toContain('كباب فحم');
    expect(htmlEn).toContain('Compare-at');
    expect(htmlEn).not.toMatch(/\d+%\s*off/i);
    expect(htmlEn).toContain('1 options');
    expect(htmlEn).toContain('1 add-ons');
    expect(htmlEn).toContain('Status toggle locked');
    expect(htmlEn).not.toContain(item1Id);
    expect(htmlEn).not.toContain(cat1Id);
    expect(htmlEn).not.toContain('opt-uuid-hidden');
    expect(htmlEn).not.toContain('addon-uuid-hidden');
    expect(htmlEn.toLowerCase()).not.toContain('delete');

    const htmlAr = renderWithI18n(
      createElement(MenuItemCard, {
        item: sampleItem,
        onEdit: () => undefined,
      }),
      'ar',
    );

    expect(htmlAr).toContain('كباب فحم');
    expect(htmlAr).toContain('السعر المرجعي');
    expect(htmlAr).toContain('تبديل الحالة مقفل');
  });

  it('renders MenuItemFormDialog in Create mode with disabled UploadIcon and in Edit mode with locked Update notice', () => {
    const createHtml = renderWithI18n(
      createElement(MenuItemFormDialog, {
        open: true,
        mode: 'create',
        category: cat1,
        item: null,
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
      'en',
    );

    expect(createHtml).toContain('Add menu item');
    expect(createHtml).toContain('Category: Grills');
    expect(createHtml).toContain('Direct icon upload is disabled');
    expect(createHtml).toContain('Create item');

    const editHtml = renderWithI18n(
      createElement(MenuItemFormDialog, {
        open: true,
        mode: 'edit',
        category: cat1,
        item: sampleItem,
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
      'ar',
    );

    expect(editHtml).toContain('تعديل صنف قائمة');
    expect(editHtml).toContain('كباب فحم');
    expect(editHtml).toContain('تم تعطيل حفظ التعديلات');
    expect(editHtml).toContain('disabled=""');
  });
});

describe('Menu items category switching & session-change stale response isolation', () => {
  it('cancels stale Category 1 GetByCategory response when Owner switches quickly to Category 2', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-a-jwt' });

    const runner = new ScopedRequestRunner();
    const cat1Deferred = deferred<Response>();
    const cat2Deferred = deferred<Response>();

    fetchMock.mockReturnValueOnce(cat1Deferred.promise);
    fetchMock.mockReturnValueOnce(cat2Deferred.promise);

    let activeItems: MenuItemData[] = [];

    const req1 = runner.run((signal) => getMenuItemsByCategory(scopeA, cat1, signal), {
      onSuccess: (items) => {
        activeItems = items;
      },
      onError: () => undefined,
    });

    // User immediately selects Category 2 while Category 1 is still loading
    const req2 = runner.run((signal) => getMenuItemsByCategory(scopeA, cat2, signal), {
      onSuccess: (items) => {
        activeItems = items;
      },
      onError: () => undefined,
    });

    cat2Deferred.resolve(
      response({
        message: 'Success',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: [
          {
            id: item2Id,
            menuCategoryId: cat2Id,
            nameAr: 'عصير مانجو',
            nameEn: 'Mango Juice',
            price: 45,
            isSoldByWeight: false,
            isActive: true,
            options: [],
            addons: [],
          },
        ],
      }),
    );

    await req2;

    // Stale Category 1 arrives late and must NOT overwrite Category 2 items
    cat1Deferred.resolve(
      response({
        message: 'Success',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: [
          {
            id: item1Id,
            menuCategoryId: cat1Id,
            nameAr: 'كباب فحم',
            nameEn: 'Charcoal Kebab',
            price: 240,
            isSoldByWeight: false,
            isActive: true,
            options: [],
            addons: [],
          },
        ],
      }),
    );
    await req1;

    expect(activeItems).toHaveLength(1);
    expect(activeItems[0].menuCategoryId).toBe(cat2Id);
    expect(activeItems[0].nameEn).toBe('Mango Juice');
  });

  it('prevents Owner A items from populating state after switching session to Owner B', async () => {
    vi.stubGlobal('fetch', fetchMock);
    let token = 'owner-a-jwt';
    configureApiAuth({ getToken: () => token });

    const runner = new ScopedRequestRunner();
    const pendingOwnerA = deferred<Response>();
    fetchMock.mockReturnValueOnce(pendingOwnerA.promise);

    let activeItems: MenuItemData[] = [];
    const reqA = runner.run((signal) => getMenuItemsByCategory(scopeA, cat1, signal), {
      onSuccess: (items) => {
        activeItems = items;
      },
      onError: () => undefined,
    });

    // Account switches to Owner B: cancel runner and clear items
    runner.cancel();
    activeItems = [];
    token = 'owner-b-jwt';

    // Owner B cannot even query Owner A's category
    await expect(getMenuItemsByCategory(scopeB, cat1)).rejects.toMatchObject({
      kind: 'ownership-unverified',
    });

    // Late Owner A resolution must be dropped
    pendingOwnerA.resolve(
      response({
        message: 'Success',
        isSucceeded: true,
        timestamp: '2026-11-28T10:00:00Z',
        data: [
          {
            id: item1Id,
            menuCategoryId: cat1Id,
            nameAr: 'كباب فحم',
            nameEn: 'Charcoal Kebab',
            price: 240,
            isSoldByWeight: false,
            isActive: true,
            options: [],
            addons: [],
          },
        ],
      }),
    );
    await reqA;

    expect(activeItems).toEqual([]);
  });
});
