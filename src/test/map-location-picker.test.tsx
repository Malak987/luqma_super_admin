import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastContext } from '../components/feedback/ToastContext';
import type { OwnerStore } from '../features/store/domain/store';
import {
  buildOwnerStoreUpdatePayload,
  createStoreFormValues,
  isStoreFormDirty,
} from '../features/store/domain/storeForm';
import { StoreLocationPickerDialog } from '../features/store/ui/StoreLocationPickerDialog';
import { ar } from '../i18n/ar';
import { I18nContext } from '../i18n/context';
import { en, type TranslationKey } from '../i18n/en';
import type { Locale } from '../i18n/locale';
import { requestBrowserLocation } from '../lib/map/geolocation';
import {
  applyGpsError,
  applyGpsSuccess,
  applyMapCenterMove,
  buildConfirmedLocationDraft,
  canConfirmMapSelection,
  createInitialMapPickerState,
} from '../lib/map/locationPickerState';
import {
  configureMapLibreWorker,
  resolveMapLibreWorkerUrl,
} from '../lib/map/loadMapLibre';
import {
  coordinatesNearlyEqual,
  getMapStyleForTheme,
  isValidCoordinates,
  isValidMapStyle,
  OPENFREEMAP_ATTRIBUTION,
  SOHAG_FALLBACK_COORDINATES,
} from '../lib/map/maplibreConfig';
import { ThemeContext } from '../theme/context';

function renderWithProviders(
  node: ReactNode,
  locale: Locale = 'ar',
  theme: 'light' | 'dark' = 'light',
): string {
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
      ThemeContext.Provider,
      { value: { theme, setTheme: () => undefined, toggleTheme: () => undefined } },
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
    ),
  );
}

describe('MapLibre configuration & OpenFreeMap styles', () => {
  it('loads valid free OpenFreeMap Light and Dark Luqma styles with zero paid keys and zero MapLibre style-spec errors', () => {
    const light = getMapStyleForTheme('light');
    const dark = getMapStyleForTheme('dark');

    expect(isValidMapStyle(light)).toBe(true);
    expect(isValidMapStyle(dark)).toBe(true);
    expect(validateStyleMin(light)).toEqual([]);
    expect(validateStyleMin(dark)).toEqual([]);
    expect(JSON.stringify(light)).toContain('tiles.openfreemap.org/planet');
    expect(JSON.stringify(dark)).toContain('tiles.openfreemap.org/planet');
    expect(JSON.stringify(light)).not.toContain('mapbox');
    expect(JSON.stringify(dark)).not.toContain('googleapis');
    expect(OPENFREEMAP_ATTRIBUTION).toContain('OpenStreetMap');
  });

  it('configures MapLibre v6 Web Worker URL explicitly so Vite dev & prod builds load maplibre-gl-worker.mjs', async () => {
    const workerUrlModule = await import('maplibre-gl/dist/maplibre-gl-worker.mjs?url');
    const resolved = resolveMapLibreWorkerUrl(workerUrlModule.default);

    expect(resolved).toBeTruthy();
    expect(resolved).toContain('maplibre-gl-worker');
    expect(resolved).toMatch(/\.mjs(\?.*)?$/);

    let registeredUrl = '';
    const applied = configureMapLibreWorker(
      {
        setWorkerUrl: (url: string) => {
          registeredUrl = url;
        },
      },
      workerUrlModule.default,
    );

    expect(applied).toBe(resolved);
    expect(registeredUrl).toBe(resolved);
    expect(configureMapLibreWorker({ setWorkerUrl: () => undefined }, '   ')).toBeNull();
  });

  it('validates coordinates strictly and rejects (0,0), NaN, and out-of-range values', () => {
    expect(isValidCoordinates(26.56, 31.69)).toBe(true);
    expect(isValidCoordinates(0, 0)).toBe(false);
    expect(isValidCoordinates(null, 31.69)).toBe(false);
    expect(isValidCoordinates(91, 31.69)).toBe(false);
    expect(isValidCoordinates(26.56, 181)).toBe(false);
    expect(isValidCoordinates(Number.NaN, 31.69)).toBe(false);
    expect(
      coordinatesNearlyEqual(
        { latitude: 26.56, longitude: 31.69 },
        { latitude: 26.5600001, longitude: 31.6900001 },
      ),
    ).toBe(true);
    expect(
      coordinatesNearlyEqual(
        { latitude: 26.56, longitude: 31.69 },
        { latitude: 26.57, longitude: 31.69 },
      ),
    ).toBe(false);
  });
});

describe('Location picker state & fallback safety', () => {
  it('opens on Sohag visual fallback when no saved coordinates exist and blocks confirming fallback', () => {
    const state = createInitialMapPickerState(null, null);

    expect(state.latitude).toBe(SOHAG_FALLBACK_COORDINATES.latitude);
    expect(state.longitude).toBe(SOHAG_FALLBACK_COORDINATES.longitude);
    expect(state.source).toBe('fallback');
    expect(canConfirmMapSelection(state)).toBe(false);
    expect(buildConfirmedLocationDraft(state)).toBeNull();
  });

  it('opens on saved server coordinates when available and allows confirming', () => {
    const state = createInitialMapPickerState({ latitude: 26.5569, longitude: 31.6948 }, null);

    expect(state.source).toBe('saved');
    expect(canConfirmMapSelection(state)).toBe(true);
    expect(buildConfirmedLocationDraft(state)).toEqual({
      latitude: 26.5569,
      longitude: 31.6948,
      source: 'saved',
    });
  });

  it('prefers unsaved local draft coordinates over saved coordinates when reopening picker', () => {
    const state = createInitialMapPickerState(
      { latitude: 26.5569, longitude: 31.6948 },
      { latitude: 26.6123, longitude: 31.7123, source: 'manual' },
    );

    expect(state.source).toBe('manual');
    expect(state.latitude).toBe(26.6123);
    expect(state.longitude).toBe(31.7123);
  });

  it('transitions to manual draft on map movement and ignores sub-epsilon jitter', () => {
    const initial = createInitialMapPickerState(null, null);
    const ignored = applyMapCenterMove(initial, {
      latitude: SOHAG_FALLBACK_COORDINATES.latitude + 1e-8,
      longitude: SOHAG_FALLBACK_COORDINATES.longitude,
    });
    expect(ignored.source).toBe('fallback');

    const moved = applyMapCenterMove(initial, { latitude: 26.6123, longitude: 31.7123 });
    expect(moved.source).toBe('manual');
    expect(canConfirmMapSelection(moved)).toBe(true);
    expect(buildConfirmedLocationDraft(moved)).toEqual({
      latitude: 26.6123,
      longitude: 31.7123,
      source: 'manual',
    });
  });

  it('updates to GPS source on success and preserves existing coordinates on GPS error', () => {
    const saved = createInitialMapPickerState({ latitude: 26.5569, longitude: 31.6948 }, null);
    const failed = applyGpsError(saved, 'permission-denied');

    expect(failed.latitude).toBe(26.5569);
    expect(failed.longitude).toBe(31.6948);
    expect(failed.source).toBe('saved');
    expect(failed.error).toBe('permission-denied');

    const located = applyGpsSuccess(failed, { latitude: 30.0444, longitude: 31.2357 });
    expect(located.source).toBe('gps');
    expect(located.latitude).toBe(30.0444);
    expect(located.longitude).toBe(31.2357);
    expect(located.error).toBeNull();
  });
});

describe('Browser geolocation error handling', () => {
  it('handles unsupported browser, permission denied, timeout, invalid (0,0), and valid coords', async () => {
    const unsupported = await requestBrowserLocation(null);
    expect(unsupported).toEqual({ ok: false, error: 'unsupported' });

    const denied = await requestBrowserLocation({
      getCurrentPosition: (_ok, err) => {
        err?.({
          code: 1,
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        } as GeolocationPositionError);
      },
    });
    expect(denied).toEqual({ ok: false, error: 'permission-denied' });

    const timedOut = await requestBrowserLocation({
      getCurrentPosition: (_ok, err) => {
        err?.({
          code: 3,
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        } as GeolocationPositionError);
      },
    });
    expect(timedOut).toEqual({ ok: false, error: 'timeout' });

    const zeroed = await requestBrowserLocation({
      getCurrentPosition: (ok) => {
        ok({ coords: { latitude: 0, longitude: 0 } } as GeolocationPosition);
      },
    });
    expect(zeroed).toEqual({ ok: false, error: 'invalid-coordinates' });

    const valid = await requestBrowserLocation({
      getCurrentPosition: (ok) => {
        ok({ coords: { latitude: 26.559, longitude: 31.695 } } as GeolocationPosition);
      },
    });
    expect(valid).toEqual({ ok: true, latitude: 26.559, longitude: 31.695 });
  });
});

describe('StoreForm draft coordinate integration', () => {
  const baseStore: OwnerStore = {
    id: 'c4a7f2d0-6f1d-4e7b-9b2e-3d6c8f4a1b22',
    nameAr: 'مطعم لقمة',
    nameEn: 'Luqma Restaurant',
    phoneNumber: '+20 100 555 0199',
    address: 'Sohag',
    iconUrl: null,
    descriptionAr: null,
    descriptionEn: null,
    mainCategoryId: 'd8f1a3c6-5b2e-4d9a-8c70-1f6b3e5a9d55',
    mainCategoryNameAr: 'مطاعم',
    mainCategoryNameEn: 'Restaurants',
    openTime: '09:00:00',
    closeTime: '23:00:00',
    priceLevel: 2,
    averageRating: null,
    ratingsCount: null,
    deliveryTimeMinutes: 30,
    deliveryFee: 15,
    latitude: null,
    longitude: null,
    isActive: true,
    isOpenNow: true,
    cuisines: [],
    images: [],
  };

  it('never silently populates fallback coordinates when server coordinates are missing', () => {
    const values = createStoreFormValues(baseStore, [], []);
    expect(values.latitude).toBeNull();
    expect(values.longitude).toBeNull();
    expect(values.locationSource).toBeNull();

    const payload = buildOwnerStoreUpdatePayload(baseStore, values, {
      cuisinesEditable: false,
      cuisinesDirty: false,
    });
    expect(payload.latitude).toBeNull();
    expect(payload.longitude).toBeNull();
  });

  it('marks form dirty and serializes confirmed manual/GPS draft coordinates without losing other fields', () => {
    const baseline = createStoreFormValues(baseStore, [], []);
    const updated = {
      ...baseline,
      latitude: 26.571234,
      longitude: 31.701234,
      locationSource: 'manual' as const,
    };

    expect(isStoreFormDirty(updated, baseline)).toBe(true);
    const payload = buildOwnerStoreUpdatePayload(baseStore, updated, {
      cuisinesEditable: false,
      cuisinesDirty: false,
    });
    expect(payload.latitude).toBe(26.571234);
    expect(payload.longitude).toBe(31.701234);
    expect(payload.nameEn).toBe('Luqma Restaurant');
  });

  it('preserves saved coordinates when the owner does not choose a new location', () => {
    const savedStore: OwnerStore = { ...baseStore, latitude: 26.5569, longitude: 31.6948 };
    const values = createStoreFormValues(savedStore, [], []);
    expect(values.locationSource).toBe('saved');

    const payload = buildOwnerStoreUpdatePayload(savedStore, values, {
      cuisinesEditable: false,
      cuisinesDirty: false,
    });
    expect(payload.latitude).toBe(26.5569);
    expect(payload.longitude).toBe(31.6948);
  });
});

describe('StoreLocationPickerDialog rendering in AR RTL & EN LTR', () => {
  it('renders visible OpenStreetMap attribution, draft-only notice, and disabled confirm on fallback', () => {
    const htmlEn = renderWithProviders(
      createElement(StoreLocationPickerDialog, {
        open: true,
        savedCoordinates: null,
        draftCoordinates: null,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
      'en',
      'light',
    );

    expect(htmlEn).toContain('OpenStreetMap contributors');
    expect(htmlEn).toContain('Initial map view (Sohag)');
    expect(htmlEn).toContain('local store form draft only');
    expect(htmlEn).toContain('disabled=""');

    const htmlAr = renderWithProviders(
      createElement(StoreLocationPickerDialog, {
        open: true,
        savedCoordinates: { latitude: 26.5569, longitude: 31.6948 },
        draftCoordinates: null,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
      'ar',
      'dark',
    );

    expect(htmlAr).toContain('تحديد موقع المطعم على الخريطة');
    expect(htmlAr).toContain('الموقع المحفوظ على الخادم');
    expect(htmlAr).toContain('26.556900');
    expect(htmlAr).toContain('31.694800');
  });
});
