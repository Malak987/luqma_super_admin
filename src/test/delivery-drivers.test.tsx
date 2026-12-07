import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastContext } from '../components/feedback/ToastContext';
import {
  createDeliveryDriver,
  getDeliveryDrivers,
  setDeliveryDriverActive,
  updateDeliveryDriver,
} from '../features/deliveryDrivers/api/deliveryDriver.api';
import DeliveryDriversPage, {
  DeliveryDriverCard,
} from '../features/deliveryDrivers/DeliveryDriversPage';
import { validateDeliveryDriverForm } from '../features/deliveryDrivers/domain/deliveryDriverForm';
import {
  groupDeliveryDriversByStatus,
  sortDeliveryDrivers,
} from '../features/deliveryDrivers/domain/deliveryDriverOrder';
import {
  formatMotorcyclePlateValue,
  getPlateDisplayTokens,
  parseMotorcyclePlate,
  validateMotorcyclePlateParts,
} from '../features/deliveryDrivers/domain/motorcyclePlate';
import { DeliveryDriverFormDialog } from '../features/deliveryDrivers/ui/DeliveryDriverFormDialog';
import { DeliveryDriverVisual } from '../features/deliveryDrivers/ui/DeliveryDriverVisual';
import { EgyptianMotoPlate } from '../features/deliveryDrivers/ui/EgyptianMotoPlate';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import type { OwnerStore } from '../features/store/domain/store';
import { StoreContext, type StoreContextValue } from '../features/store/session/context';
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
const driverId = 'a2d9e1f4-3b6c-4f8a-9d10-5e7b2c4a6f33';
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

describe('DeliveryDriver API', () => {
  it('calls GET /api/DeliveryDriver/GetAll?storeId={storeId} and handles verified empty list and normalized items', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'تم جلب سواقين المحل بنجاح',
        data: [],
        isSucceeded: true,
        timestamp: '2026-11-29T03:24:22.6351061Z',
      }),
    );

    const emptyList = await getDeliveryDrivers(scope);
    expect(emptyList).toEqual([]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://luqma-api.runasp.net/api/DeliveryDriver/GetAll?storeId=${storeId}`);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer owner-token');

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'تم جلب سواقين المحل بنجاح',
        data: [
          {
            id: driverId,
            storeId,
            name: 'أحمد محمود',
            phoneNumber: '01012345678',
            motorcycleNumber: 'ص أ ج 1234',
            isActive: true,
          },
        ],
        isSucceeded: true,
        timestamp: '2026-11-29T03:24:22Z',
      }),
    );

    const populated = await getDeliveryDrivers(scope);
    expect(populated).toEqual([
      {
        id: driverId,
        storeId,
        name: 'أحمد محمود',
        phoneNumber: '01012345678',
        motorcycleNumber: 'ص أ ج 1234',
        isActive: true,
      },
    ]);
  });

  it('rejects drivers from another store and refuses network calls without verified scope', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    await expect(getDeliveryDrivers(undefined)).rejects.toMatchObject({
      kind: 'ownership-unverified',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      response({
        message: 'ok',
        data: [
          {
            id: driverId,
            storeId: otherStoreId,
            name: 'Other',
            phoneNumber: '01012345678',
            motorcycleNumber: 'XYZ-99',
            isActive: true,
          },
        ],
        isSucceeded: true,
        timestamp: '2026-11-29T03:24:22Z',
      }),
    );

    await expect(getDeliveryDrivers(scope)).rejects.toMatchObject({
      kind: 'ownership-unverified',
    });
  });

  it('sends exact SaveDeliveryDriverRequest, UpdateDeliveryDriverRequest, and SetDeliveryDriverActiveRequest payloads', async () => {
    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    fetchMock.mockResolvedValueOnce(
      response({ message: 'ok', data: '', isSucceeded: true, timestamp: '' }),
    );
    await createDeliveryDriver(scope, {
      name: '  أحمد محمود  ',
      phoneNumber: ' 01012345678 ',
      motorcycleNumber: ' ABC-123 ',
    });
    const [createUrl, createInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe('https://luqma-api.runasp.net/api/DeliveryDriver/Create');
    expect(createInit.method).toBe('POST');
    expect(JSON.parse(String(createInit.body))).toEqual({
      storeId,
      name: 'أحمد محمود',
      phoneNumber: '01012345678',
      motorcycleNumber: 'ABC-123',
    });

    fetchMock.mockResolvedValueOnce(
      response({ message: 'ok', data: '', isSucceeded: true, timestamp: '' }),
    );
    await updateDeliveryDriver(scope, driverId, {
      name: 'أحمد علي',
      phoneNumber: '01099999999',
      motorcycleNumber: 'DEF-456',
    });
    const [updateUrl, updateInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(updateUrl).toBe(`https://luqma-api.runasp.net/api/DeliveryDriver/Update/${driverId}`);
    expect(updateInit.method).toBe('PUT');
    expect(JSON.parse(String(updateInit.body))).toEqual({
      name: 'أحمد علي',
      phoneNumber: '01099999999',
      motorcycleNumber: 'DEF-456',
    });

    fetchMock.mockResolvedValueOnce(
      response({ message: 'ok', data: '', isSucceeded: true, timestamp: '' }),
    );
    await setDeliveryDriverActive(scope, driverId, false);
    const [activeUrl, activeInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(activeUrl).toBe(`https://luqma-api.runasp.net/api/DeliveryDriver/SetActive/${driverId}`);
    expect(activeInit.method).toBe('PUT');
    expect(JSON.parse(String(activeInit.body))).toEqual({ isActive: false });
  });

  it('surfaces business failures and validates form inputs before network calls', async () => {
    expect(
      validateDeliveryDriverForm({ name: '', phoneNumber: '123', motorcycleNumber: '' }),
    ).toEqual({
      name: 'nameRequired',
      phoneNumber: 'phoneInvalid',
      motorcycleNumber: 'motorcycleRequired',
    });
    expect(
      validateDeliveryDriverForm({
        name: 'Ahmed',
        phoneNumber: '+20 100 555 0199',
        motorcycleNumber: 'ABC-1234',
      }),
    ).toEqual({});

    vi.stubGlobal('fetch', fetchMock);
    configureApiAuth({ getToken: () => 'owner-token' });

    await expect(
      createDeliveryDriver(scope, { name: '', phoneNumber: '', motorcycleNumber: '' }),
    ).rejects.toMatchObject({ kind: 'invalid-request' });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      response({
        message: 'غير مصرح: هذا المحل ليس ملكك',
        data: null,
        isSucceeded: false,
        timestamp: '',
      }),
    );

    await expect(
      setDeliveryDriverActive(scope, driverId, true),
    ).rejects.toMatchObject({ kind: 'business' });
  });
});

describe('DeliveryDrivers UI rendering in EN and AR', () => {
  it('renders DeliveryDriversPage and DeliveryDriverFormDialog without delete controls or exposed internal IDs', () => {
    const pageEn = renderWithProviders(createElement(DeliveryDriversPage), 'en');
    expect(pageEn).toContain('Delivery Drivers');
    expect(pageEn).toContain('New driver');
    expect(pageEn).toContain('Marouska');
    expect(pageEn).not.toContain(storeId);
    expect(pageEn.toLowerCase()).not.toContain('delete');

    const pageAr = renderWithProviders(createElement(DeliveryDriversPage), 'ar');
    expect(pageAr).toContain('سائقو التوصيل');
    expect(pageAr).toContain('إضافة سائق');
    expect(pageAr).toContain('ماروسكا');
    expect(pageAr).not.toContain(storeId);
    expect(pageAr).not.toContain('حذف');

    const dialogAr = renderWithProviders(
      createElement(DeliveryDriverFormDialog, {
        open: true,
        mode: 'create',
        driver: null,
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
      'ar',
    );
    expect(dialogAr).toContain('إضافة سائق توصيل جديد');
    expect(dialogAr).toContain('اسم السائق');
    expect(dialogAr).toContain('رقم الهاتف');
    expect(dialogAr).toContain('حروف اللوحة');
    expect(dialogAr).toContain('أرقام اللوحة');
    expect(dialogAr).toContain('معاينة بطاقة السائق');
    expect(dialogAr).toContain('EGYPT');
    expect(dialogAr).toContain('مصر');
    expect(dialogAr).toContain('data-egypt-plate="true"');
    expect(dialogAr).toContain('data-driver-active="true"');
  });

  it('parses, formats, validates, and renders authentic two-field Egyptian motorcycle plates', () => {
    expect(parseMotorcyclePlate('صسف 3543')).toEqual({
      letters: 'ص س ف',
      numbers: '3543',
    });
    expect(parseMotorcyclePlate('ص س ف ٣٥٤٣')).toEqual({
      letters: 'ص س ف',
      numbers: '٣٥٤٣',
    });
    expect(parseMotorcyclePlate('LQM-404')).toEqual({
      letters: 'LQM',
      numbers: '404',
    });
    expect(formatMotorcyclePlateValue({ letters: 'صسف', numbers: '3543' })).toBe(
      'ص س ف 3543',
    );
    expect(formatMotorcyclePlateValue({ letters: 'abc', numbers: '1234' })).toBe(
      'ABC 1234',
    );

    expect(
      getPlateDisplayTokens({ letters: 'ص س ف', numbers: '3543' }, 'ar'),
    ).toEqual({
      letterChars: ['ص', 'س', 'ف'],
      numberChars: ['٣', '٥', '٤', '٣'],
      isArabicLetters: true,
    });
    expect(
      getPlateDisplayTokens({ letters: 'LQM', numbers: '404' }, 'en'),
    ).toEqual({
      letterChars: ['L', 'Q', 'M'],
      numberChars: ['4', '0', '4'],
      isArabicLetters: false,
    });

    expect(validateMotorcyclePlateParts({ letters: '', numbers: '' })).toEqual({
      plateLetters: 'plateLettersRequired',
      plateNumbers: 'plateNumbersRequired',
    });
    expect(validateMotorcyclePlateParts({ letters: '123', numbers: 'abc' })).toEqual({
      plateLetters: 'plateLettersInvalid',
      plateNumbers: 'plateNumbersInvalid',
    });
    expect(validateMotorcyclePlateParts({ letters: 'ص س ف', numbers: '3543' })).toEqual({});

    const plateAr = renderWithProviders(
      createElement(EgyptianMotoPlate, { letters: 'ص س ف', numbers: '3543', isActive: true }),
      'ar',
    );
    expect(plateAr).toContain('EGYPT');
    expect(plateAr).toContain('مصر');
    expect(plateAr).toContain('>ص<');
    expect(plateAr).toContain('>س<');
    expect(plateAr).toContain('>ف<');
    expect(plateAr).toContain('>٣<');
    expect(plateAr).toContain('>٥<');
    expect(plateAr).toContain('>٤<');
  });

  it('orders and groups delivery drivers deterministically and renders visual scooter cards and live edit preview', () => {
    const unsorted = [
      {
        id: 'd1',
        storeId,
        name: 'Driver 10',
        phoneNumber: '01010000010',
        motorcycleNumber: 'XYZ-10',
        isActive: false,
      },
      {
        id: 'd2',
        storeId,
        name: 'Driver 2',
        phoneNumber: '01010000002',
        motorcycleNumber: 'ABC-02',
        isActive: true,
      },
      {
        id: 'd3',
        storeId,
        name: 'Driver 1',
        phoneNumber: '01010000001',
        motorcycleNumber: 'ABC-01',
        isActive: true,
      },
      {
        id: 'd4',
        storeId,
        name: 'Driver 3',
        phoneNumber: '01010000003',
        motorcycleNumber: 'XYZ-03',
        isActive: false,
      },
    ];

    expect(sortDeliveryDrivers(unsorted).map((item) => item.name)).toEqual([
      'Driver 1',
      'Driver 2',
      'Driver 3',
      'Driver 10',
    ]);

    const grouped = groupDeliveryDriversByStatus(unsorted);
    expect(grouped.map((group) => group.key)).toEqual(['active', 'inactive']);
    expect(grouped[0].drivers.map((item) => item.name)).toEqual(['Driver 1', 'Driver 2']);
    expect(grouped[1].drivers.map((item) => item.name)).toEqual(['Driver 3', 'Driver 10']);

    const visualActiveEn = renderWithProviders(
      createElement(DeliveryDriverVisual, { isActive: true }),
      'en',
    );
    expect(visualActiveEn).toContain('data-driver-active="true"');
    expect(visualActiveEn).toContain('Active delivery motorcycle ready for dispatch');

    const visualInactiveAr = renderWithProviders(
      createElement(DeliveryDriverVisual, { isActive: false }),
      'ar',
    );
    expect(visualInactiveAr).toContain('data-driver-active="false"');
    expect(visualInactiveAr).toContain('دراجة توصيل متوقفة وغير نشطة');

    const cardAr = renderWithProviders(
      createElement(DeliveryDriverCard, {
        driver: {
          id: driverId,
          storeId,
          name: 'أحمد محمود',
          phoneNumber: '01012345678',
          motorcycleNumber: 'ص س ف 3543',
          isActive: true,
        },
        busy: false,
        onToggleActive: () => undefined,
        onEdit: () => undefined,
      }),
      'ar',
    );
    expect(cardAr).toContain('أحمد محمود');
    expect(cardAr).toContain('01012345678');
    expect(cardAr).toContain('data-egypt-plate="true"');
    expect(cardAr).toContain('EGYPT');
    expect(cardAr).toContain('مصر');
    expect(cardAr).toContain('>ص<');
    expect(cardAr).toContain('>٣<');
    expect(cardAr).toContain('نشط');
    expect(cardAr).toContain('data-driver-card-active="true"');
    expect(cardAr).not.toContain('حذف');

    const editDialogEn = renderWithProviders(
      createElement(DeliveryDriverFormDialog, {
        open: true,
        mode: 'edit',
        driver: {
          id: driverId,
          storeId,
          name: 'Karim Hassan',
          phoneNumber: '01099887766',
          motorcycleNumber: 'LQM-404',
          isActive: false,
        },
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
      'en',
    );
    expect(editDialogEn).toContain('Live driver preview');
    expect(editDialogEn).toContain('Karim Hassan');
    expect(editDialogEn).toContain('01099887766');
    expect(editDialogEn).toContain('Plate letters');
    expect(editDialogEn).toContain('Plate numbers');
    expect(editDialogEn).toContain('value="LQM"');
    expect(editDialogEn).toContain('value="404"');
    expect(editDialogEn).toContain('data-egypt-plate="true"');
    expect(editDialogEn).toContain('data-plate-active="false"');
    expect(editDialogEn).toContain('data-driver-active="false"');
  });
});
