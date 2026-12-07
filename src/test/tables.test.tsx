import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastContext } from '../components/feedback/ToastContext';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import type { OwnerStore } from '../features/store/domain/store';
import { StoreContext, type StoreContextValue } from '../features/store/session/context';
import {
  createTable,
  getTables,
  setTableActive,
  updateTable,
} from '../features/tables/api/table.api';
import { validateTableForm } from '../features/tables/domain/tableForm';
import {
  getTableSeatingTier,
  groupTablesBySeatingTier,
  sortTablesBySeatingOrder,
} from '../features/tables/domain/tableSeating';
import TablesPage, { TableSeatingCard } from '../features/tables/TablesPage';
import { TableFormDialog } from '../features/tables/ui/TableFormDialog';
import { TableVisual } from '../features/tables/ui/TableVisual';
import { ar } from '../i18n/ar';
import { I18nContext } from '../i18n/context';
import { en, type TranslationKey } from '../i18n/en';
import type { Locale } from '../i18n/locale';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { ThemeContext } from '../theme/context';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const otherStoreId = 'd8f1a3c6-5b2e-4d9a-8c70-1f6b3e5a9d55';
const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const tableId = 'c7b3a62d-1c16-4e2c-84f5-29f671d4bee6';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);

const sampleStore: OwnerStore = {
  id: storeId,
  nameAr: 'ماروسكا',
  nameEn: 'Marouska',
  phoneNumber: '+20 100 555 0199',
  address: 'Sohag',
  iconUrl: null,
  descriptionAr: null,
  descriptionEn: null,
  mainCategoryId: null,
  mainCategoryNameAr: 'مطاعم',
  mainCategoryNameEn: 'Restaurants',
  openTime: '10:00:00',
  closeTime: '23:00:00',
  priceLevel: 2,
  averageRating: null,
  ratingsCount: null,
  deliveryTimeMinutes: 30,
  deliveryFee: 0,
  latitude: null,
  longitude: null,
  isActive: true,
  isOpenNow: true,
  cuisines: [],
  images: [],
};

function renderWithProviders(node: ReactNode, locale: Locale = 'en'): string {
  const dict = locale === 'ar' ? ar : en;
  const t = (key: TranslationKey, vars?: Record<string, string | number>) => {
    let text: string = dict[key];
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  };

  const storeValue: StoreContextValue = {
    store: sampleStore,
    scope,
    status: 'success',
    error: null,
    saving: false,
    saveError: null,
    reload: async () => undefined,
    updateStore: async () => undefined,
    uploadIcon: async () => undefined,
    clearSaveError: () => undefined,
  };

  return renderToStaticMarkup(
    createElement(
      ThemeContext.Provider,
      { value: { theme: 'light', setTheme: () => undefined, toggleTheme: () => undefined } },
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
          createElement(StoreContext.Provider, { value: storeValue }, node),
        ),
      ),
    ),
  );
}

const fetchMock = vi.fn();

afterEach(() => {
  resetApiAuth();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('Tables API', () => {
  it('calls GET /api/Tables/GetAll?storeId={storeId} and parses active and inactive tables', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });
    fetchMock.mockResolvedValue(
      response({
        message: 'تم جلب ترابيزات المحل بنجاح',
        data: [
          { id: tableId, storeId, name: 'بار 1', capacity: 2, isActive: true },
          {
            id: '1cd1def5-34a6-4a35-a181-94ed03b48cc0',
            storeId,
            name: 'صالة 2',
            capacity: 6,
            isActive: false,
          },
        ],
        isSucceeded: true,
        timestamp: '2026-11-29T03:24:27.5191524Z',
      }),
    );

    const tables = await getTables(scope);
    expect(tables).toHaveLength(2);
    expect(tables[0]).toEqual({
      id: tableId,
      storeId,
      name: 'بار 1',
      capacity: 2,
      isActive: true,
    });
    expect(tables[1].isActive).toBe(false);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://luqma-api.runasp.net/api/Tables/GetAll?storeId=${storeId}`);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer owner-token');
  });

  it('rejects tables belonging to a different store and blocks calls without verified scope', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    await expect(getTables(null)).rejects.toMatchObject({ kind: 'ownership-unverified' });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      response({
        message: 'ok',
        data: [{ id: tableId, storeId: otherStoreId, name: 'Other', capacity: 4, isActive: true }],
        isSucceeded: true,
        timestamp: '2026-11-29T03:24:27Z',
      }),
    );

    await expect(getTables(scope)).rejects.toMatchObject({ kind: 'ownership-unverified' });
  });

  it('creates a table with exact SaveTableRequest payload { storeId, name, capacity }', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });
    fetchMock.mockResolvedValue(
      response({
        message: 'تم إضافة الترابيزة بنجاح',
        data: { id: tableId, storeId, name: 'صالة 1', capacity: 4, isActive: true },
        isSucceeded: true,
        timestamp: '2026-11-29T00:54:39Z',
      }),
    );

    const created = await createTable(scope, { name: '  صالة 1  ', capacity: 4 });
    expect(created).toEqual({
      id: tableId,
      storeId,
      name: 'صالة 1',
      capacity: 4,
      isActive: true,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://luqma-api.runasp.net/api/Tables/Create');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      storeId,
      name: 'صالة 1',
      capacity: 4,
    });
  });

  it('updates a table with exact UpdateTableRequest payload { name, capacity } and toggles SetActive', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'تم تحديث بيانات الترابيزة بنجاح',
        data: { id: tableId, storeId, name: 'تراس 3', capacity: 6, isActive: true },
        isSucceeded: true,
        timestamp: '2026-11-29T03:18:41Z',
      }),
    );

    const updated = await updateTable(scope, tableId, { name: 'تراس 3', capacity: 6 });
    expect(updated?.capacity).toBe(6);

    const [updateUrl, updateInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(updateUrl).toBe(`https://luqma-api.runasp.net/api/Tables/Update/${tableId}`);
    expect(updateInit.method).toBe('PUT');
    expect(JSON.parse(String(updateInit.body))).toEqual({ name: 'تراس 3', capacity: 6 });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'تم إيقاف الترابيزة',
        data: '',
        isSucceeded: true,
        timestamp: '2026-11-29T03:19:00Z',
      }),
    );

    await setTableActive(scope, tableId, false);
    const [activeUrl, activeInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(activeUrl).toBe(`https://luqma-api.runasp.net/api/Tables/SetActive/${tableId}`);
    expect(activeInit.method).toBe('PUT');
    expect(JSON.parse(String(activeInit.body))).toEqual({ isActive: false });
  });

  it('validates table form fields and rejects invalid payloads before fetch', async () => {
    expect(validateTableForm({ name: '   ', capacity: '4' })).toEqual({ name: 'nameRequired' });
    expect(validateTableForm({ name: 'A'.repeat(101), capacity: '4' })).toEqual({
      name: 'nameMaxLength',
    });
    expect(validateTableForm({ name: 'Hall 1', capacity: '0' })).toEqual({
      capacity: 'capacityInvalid',
    });
    expect(validateTableForm({ name: 'Hall 1', capacity: '2.5' })).toEqual({
      capacity: 'capacityInvalid',
    });
    expect(validateTableForm({ name: 'Hall 1', capacity: '4' })).toEqual({});

    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });
    await expect(createTable(scope, { name: '', capacity: 4 })).rejects.toMatchObject({
      kind: 'invalid-request',
    });
    await expect(updateTable(scope, 'not-a-uuid', { name: 'A', capacity: 2 })).rejects.toMatchObject({
      kind: 'invalid-request',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Tables UI rendering in EN and AR', () => {
  it('renders TablesPage and TableFormDialog without delete controls or exposed internal IDs', () => {
    const pageEn = renderWithProviders(createElement(TablesPage), 'en');
    expect(pageEn).toContain('Tables');
    expect(pageEn).toContain('New table');
    expect(pageEn).toContain('Marouska');
    expect(pageEn).not.toContain(storeId);
    expect(pageEn.toLowerCase()).not.toContain('delete');

    const pageAr = renderWithProviders(createElement(TablesPage), 'ar');
    expect(pageAr).toContain('الطاولات');
    expect(pageAr).toContain('إضافة طاولة');
    expect(pageAr).toContain('ماروسكا');
    expect(pageAr).not.toContain(storeId);
    expect(pageAr).not.toContain('حذف');

    const dialogAr = renderWithProviders(
      createElement(TableFormDialog, {
        open: true,
        mode: 'create',
        table: null,
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
      'ar',
    );
    expect(dialogAr).toContain('إضافة طاولة جديدة');
    expect(dialogAr).toContain('اسم الطاولة');
    expect(dialogAr).toContain('سعة الجلوس');
    expect(dialogAr).toContain('معاينة شكل الطاولة');
    expect(dialogAr).toContain('data-tier="booth"');
    expect(dialogAr).toContain('data-active="true"');
  });

  it('maps table seating capacity to the 4 visual tiers and renders SVG visuals with active/inactive states', () => {
    expect(getTableSeatingTier(1)).toBe('chairs');
    expect(getTableSeatingTier(2)).toBe('chairs');
    expect(getTableSeatingTier(3)).toBe('booth');
    expect(getTableSeatingTier(4)).toBe('booth');
    expect(getTableSeatingTier(5)).toBe('doubleBooth');
    expect(getTableSeatingTier(6)).toBe('doubleBooth');
    expect(getTableSeatingTier(7)).toBe('banquet');
    expect(getTableSeatingTier(12)).toBe('banquet');

    const chairsEn = renderWithProviders(
      createElement(TableVisual, { capacity: 2, isActive: true }),
      'en',
    );
    expect(chairsEn).toContain('data-tier="chairs"');
    expect(chairsEn).toContain('data-active="true"');
    expect(chairsEn).toContain('Chairs seating layout for 2 seats');

    const doubleBoothEn = renderWithProviders(
      createElement(TableVisual, { capacity: 6, isActive: true }),
      'en',
    );
    expect(doubleBoothEn).toContain('data-tier="doubleBooth"');
    expect(doubleBoothEn).toContain('Double booth seating layout for 6 seats');

    const banquetInactiveEn = renderWithProviders(
      createElement(TableVisual, { capacity: 12, isActive: false }),
      'en',
    );
    expect(banquetInactiveEn).toContain('data-tier="banquet"');
    expect(banquetInactiveEn).toContain('data-active="false"');
    expect(banquetInactiveEn).toContain('>12<');

    const banquetAr = renderWithProviders(
      createElement(TableVisual, { capacity: 10, isActive: true }),
      'ar',
    );
    expect(banquetAr).toContain('data-tier="banquet"');
    expect(banquetAr).toContain('تصميم طاولة كبيرة');
  });

  it('renders visual seating cards and edit dialog live preview with accurate state and no delete actions', () => {
    const activeCardEn = renderWithProviders(
      createElement(TableSeatingCard, {
        table: { id: tableId, storeId, name: 'Terrace 4', capacity: 4, isActive: true },
        busy: false,
        onToggleActive: () => undefined,
        onEdit: () => undefined,
      }),
      'en',
    );
    expect(activeCardEn).toContain('Terrace 4');
    expect(activeCardEn).toContain('Booth');
    expect(activeCardEn).toContain('4 seats');
    expect(activeCardEn).toContain('Active');
    expect(activeCardEn).toContain('data-table-tier="booth"');
    expect(activeCardEn).toContain('data-table-active="true"');
    expect(activeCardEn.toLowerCase()).not.toContain('delete');

    const inactiveCardAr = renderWithProviders(
      createElement(TableSeatingCard, {
        table: { id: tableId, storeId, name: 'قاعة كبرى', capacity: 10, isActive: false },
        busy: false,
        onToggleActive: () => undefined,
        onEdit: () => undefined,
      }),
      'ar',
    );
    expect(inactiveCardAr).toContain('قاعة كبرى');
    expect(inactiveCardAr).toContain('طاولة كبيرة');
    expect(inactiveCardAr).toContain('غير نشطة');
    expect(inactiveCardAr).toContain('data-table-tier="banquet"');
    expect(inactiveCardAr).toContain('data-table-active="false"');
    expect(inactiveCardAr).not.toContain('حذف');

    const editDialogEn = renderWithProviders(
      createElement(TableFormDialog, {
        open: true,
        mode: 'edit',
        table: { id: tableId, storeId, name: 'VIP Banquet', capacity: 10, isActive: false },
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
      'en',
    );
    expect(editDialogEn).toContain('Live seating preview');
    expect(editDialogEn).toContain('VIP Banquet');
    expect(editDialogEn).toContain('Banquet');
    expect(editDialogEn).toContain('data-tier="banquet"');
    expect(editDialogEn).toContain('data-active="false"');
    expect(editDialogEn).toContain('Quick seating presets');
  });

  it('sorts and groups tables deterministically by seating tier, capacity, and natural name', () => {
    const unsorted = [
      { id: 't1', storeId, name: 'VIP 2', capacity: 10, isActive: true },
      { id: 't2', storeId, name: 'Hall 10', capacity: 4, isActive: true },
      { id: 't3', storeId, name: 'Bar 2', capacity: 2, isActive: true },
      { id: 't4', storeId, name: 'Hall 2', capacity: 4, isActive: false },
      { id: 't5', storeId, name: 'Booth 1', capacity: 6, isActive: true },
      { id: 't6', storeId, name: 'Bar 1', capacity: 1, isActive: true },
    ];

    const sorted = sortTablesBySeatingOrder(unsorted);
    expect(sorted.map((item) => item.name)).toEqual([
      'Bar 1',
      'Bar 2',
      'Hall 2',
      'Hall 10',
      'Booth 1',
      'VIP 2',
    ]);

    const grouped = groupTablesBySeatingTier(unsorted);
    expect(grouped.map((group) => group.tier)).toEqual([
      'chairs',
      'booth',
      'doubleBooth',
      'banquet',
    ]);
    expect(grouped[0].tables.map((item) => item.name)).toEqual(['Bar 1', 'Bar 2']);
    expect(grouped[1].tables.map((item) => item.name)).toEqual(['Hall 2', 'Hall 10']);
    expect(grouped[2].tables.map((item) => item.name)).toEqual(['Booth 1']);
    expect(grouped[3].tables.map((item) => item.name)).toEqual(['VIP 2']);
  });
});
