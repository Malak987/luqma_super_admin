import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crosshair,
  Info,
  LocateFixed,
  MapPin,
  X,
} from 'lucide-react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import type { TranslationKey } from '../../../i18n/en';
import { cx } from '../../../lib/cx';
import { requestBrowserLocation, type GeolocationErrorCode } from '../../../lib/map/geolocation';
import {
  applyGpsError,
  applyGpsSuccess,
  applyMapCenterMove,
  buildConfirmedLocationDraft,
  canConfirmMapSelection,
  createInitialMapPickerState,
  type ConfirmedLocationDraft,
  type LocationSource,
  type MapPickerState,
} from '../../../lib/map/locationPickerState';
import {
  coordinatesNearlyEqual,
  formatCoordinate,
  getMapStyleForTheme,
  MAP_ZOOM,
  OPENFREEMAP_ATTRIBUTION,
  type Coordinates,
} from '../../../lib/map/maplibreConfig';
import { loadMapLibre } from '../../../lib/map/loadMapLibre';
import { useTheme } from '../../../theme/context';
import styles from './StoreLocationPickerDialog.module.css';

interface MapRuntimeErrorRecord {
  message: string;
  status?: number;
  url?: string;
  sourceId?: string;
}

interface MapRuntimeDiagnostics {
  workerUrl: string;
  theme: 'light' | 'dark';
  isStyleLoaded: boolean;
  loaded: boolean;
  areTilesLoaded: boolean;
  hasOpenMapTilesSource: boolean;
  layerCount: number;
  events: {
    styleLoad: number;
    load: number;
    sourceData: number;
    openMapTilesSourceLoaded: number;
    tileLoaded: number;
    error: number;
    webglContextLost: number;
  };
  lastError: MapRuntimeErrorRecord | null;
}

declare global {
  interface Window {
    __LUQMA_MAP_DIAGNOSTICS__?: MapRuntimeDiagnostics;
  }
}

interface StoreLocationPickerDialogProps {
  open: boolean;
  savedCoordinates: Coordinates | null;
  draftCoordinates: ConfirmedLocationDraft | null;
  onClose: () => void;
  onConfirm: (draft: ConfirmedLocationDraft) => void;
}

const geoErrorKeys: Record<GeolocationErrorCode, TranslationKey> = {
  unsupported: 'map.gpsUnsupported',
  'permission-denied': 'map.gpsPermissionDenied',
  'position-unavailable': 'map.gpsUnavailable',
  timeout: 'map.gpsTimeout',
  'invalid-coordinates': 'map.gpsInvalidCoordinates',
};

const sourceBadgeMeta: Record<
  LocationSource,
  { key: TranslationKey; tone: 'success' | 'info' | 'accent' | 'neutral' }
> = {
  saved: { key: 'map.sourceSaved', tone: 'success' },
  gps: { key: 'map.sourceGps', tone: 'info' },
  manual: { key: 'map.sourceManual', tone: 'accent' },
  fallback: { key: 'map.sourceFallback', tone: 'neutral' },
};

export function StoreLocationPickerDialog({
  open,
  savedCoordinates,
  draftCoordinates,
  onClose,
  onConfirm,
}: StoreLocationPickerDialogProps) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const titleId = useId();

  const [pickerState, setPickerState] = useState<MapPickerState>(() =>
    createInitialMapPickerState(savedCoordinates, draftCoordinates),
  );
  const [mapLoading, setMapLoading] = useState(true);
  const [mapLoadError, setMapLoadError] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const programmaticMoveRef = useRef(false);
  const locateRequestIdRef = useRef(0);
  const initialThemeRef = useRef(theme);
  initialThemeRef.current = theme;
  const appliedThemeRef = useRef(theme);
  const savedCoordsRef = useRef(savedCoordinates);
  savedCoordsRef.current = savedCoordinates;
  const draftCoordsRef = useRef(draftCoordinates);
  draftCoordsRef.current = draftCoordinates;

  // Reset picker state strictly when the dialog opens (never on parent re-renders while open).
  useEffect(() => {
    if (!open) {
      return;
    }
    locateRequestIdRef.current += 1;
    programmaticMoveRef.current = false;
    setPickerState(createInitialMapPickerState(savedCoordsRef.current, draftCoordsRef.current));
    setMapLoading(true);
    setMapLoadError(false);
    setIsPanning(false);
  }, [open]);

  // Close on Escape key while open.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  // Initialize and clean up MapLibre GL JS instance cleanly.
  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    let instance: MapLibreMap | null = null;
    let resizeFrameId: number | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const initial = createInitialMapPickerState(savedCoordsRef.current, draftCoordsRef.current);
    const initialZoom =
      initial.source === 'gps'
        ? MAP_ZOOM.gps
        : initial.source === 'saved' || initial.source === 'manual'
          ? MAP_ZOOM.saved
          : MAP_ZOOM.fallback;

    const eventCounts = {
      styleLoad: 0,
      load: 0,
      sourceData: 0,
      openMapTilesSourceLoaded: 0,
      tileLoaded: 0,
      error: 0,
      webglContextLost: 0,
    };
    let configuredWorkerUrl = '';
    let lastError: MapRuntimeErrorRecord | null = null;

    const publishDevDiagnostics = (trigger: string) => {
      if (!import.meta.env.DEV || !instance) {
        return;
      }
      const style = instance.getStyle();
      const snapshot: MapRuntimeDiagnostics = {
        workerUrl: configuredWorkerUrl,
        theme: appliedThemeRef.current,
        isStyleLoaded: Boolean(instance.isStyleLoaded()),
        loaded: Boolean(instance.loaded()),
        areTilesLoaded: Boolean(instance.areTilesLoaded()),
        hasOpenMapTilesSource: Boolean(instance.getSource('openmaptiles')),
        layerCount: Array.isArray(style?.layers) ? style.layers.length : 0,
        events: { ...eventCounts },
        lastError,
      };
      if (typeof window !== 'undefined') {
        window.__LUQMA_MAP_DIAGNOSTICS__ = snapshot;
      }
      if (trigger === 'error' || trigger === 'webglcontextlost') {
        console.error(`[Luqma MapLibre ${trigger}]`, snapshot);
      } else if (trigger === 'style.load' || trigger === 'load') {
        console.info(`[Luqma MapLibre ${trigger}]`, snapshot);
      }
    };

    const handleMoveStart = (event?: { originalEvent?: unknown }) => {
      if (event?.originalEvent) {
        programmaticMoveRef.current = false;
      }
      if (!programmaticMoveRef.current) {
        setIsPanning(true);
      }
    };

    const handleMoveEnd = () => {
      setIsPanning(false);
      if (!instance) {
        return;
      }
      if (programmaticMoveRef.current) {
        programmaticMoveRef.current = false;
        return;
      }
      const center = instance.getCenter();
      setPickerState((current) =>
        applyMapCenterMove(current, { latitude: center.lat, longitude: center.lng }),
      );
    };

    const handleStyleLoad = () => {
      eventCounts.styleLoad += 1;
      if (!cancelled && instance) {
        instance.resize();
        publishDevDiagnostics('style.load');
      }
    };

    const handleLoad = () => {
      eventCounts.load += 1;
      if (!cancelled && instance) {
        instance.resize();
        setMapLoading(false);
        setMapLoadError(false);
        publishDevDiagnostics('load');
      }
    };

    const handleSourceData = (event: {
      sourceId?: string;
      isSourceLoaded?: boolean;
      tile?: unknown;
    }) => {
      eventCounts.sourceData += 1;
      if (event.sourceId === 'openmaptiles' && event.tile) {
        eventCounts.tileLoaded += 1;
      }
      if (
        !cancelled &&
        event.sourceId === 'openmaptiles' &&
        event.isSourceLoaded === true
      ) {
        eventCounts.openMapTilesSourceLoaded += 1;
        setMapLoading(false);
        setMapLoadError(false);
      }
      publishDevDiagnostics('sourcedata');
    };

    const handleWebglContextLost = () => {
      eventCounts.webglContextLost += 1;
      lastError = { message: 'WebGL context lost' };
      publishDevDiagnostics('webglcontextlost');
      if (!cancelled) {
        setMapLoading(false);
        setMapLoadError(true);
      }
    };

    const handleError = (event: { error?: unknown; sourceId?: string }) => {
      eventCounts.error += 1;
      const errObj = event?.error as
        | { message?: string; status?: number; url?: string }
        | undefined;
      lastError = {
        message: errObj?.message ?? String(event?.error ?? 'Unknown map error'),
        status: errObj?.status,
        url: errObj?.url,
        sourceId: event?.sourceId,
      };
      publishDevDiagnostics('error');
      if (!cancelled) {
        setMapLoading(false);
        setMapLoadError(true);
      }
    };

    void loadMapLibre()
      .then((maplibregl) => {
        if (cancelled || !containerRef.current) {
          return;
        }

        configuredWorkerUrl =
          typeof maplibregl.getWorkerUrl === 'function' ? maplibregl.getWorkerUrl() : '';

        const startTheme = initialThemeRef.current;
        appliedThemeRef.current = startTheme;
        const map = new maplibregl.Map({
          container: containerRef.current,
          style: getMapStyleForTheme(startTheme),
          center: [initial.longitude, initial.latitude],
          zoom: initialZoom,
          minZoom: MAP_ZOOM.min,
          maxZoom: MAP_ZOOM.max,
          attributionControl: false,
        });

        instance = map;
        mapRef.current = map;

        map.on('style.load', handleStyleLoad);
        map.on('load', handleLoad);
        map.on('sourcedata', handleSourceData);
        map.on('webglcontextlost', handleWebglContextLost);
        map.on('error', handleError);
        map.on('movestart', handleMoveStart);
        map.on('moveend', handleMoveEnd);

        // Ensure canvas matches final modal dimensions after layout paint.
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          resizeFrameId = window.requestAnimationFrame(() => {
            if (!cancelled && instance) {
              instance.resize();
            }
          });
        }

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            if (!cancelled && instance) {
              instance.resize();
            }
          });
          resizeObserver.observe(containerRef.current);
        }
      })
      .catch((error: unknown) => {
        if (import.meta.env.DEV) {
          console.error('[Luqma MapLibre init failed]', error);
        }
        if (!cancelled) {
          setMapLoading(false);
          setMapLoadError(true);
        }
      });

    return () => {
      cancelled = true;
      locateRequestIdRef.current += 1;
      if (resizeFrameId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(resizeFrameId);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (instance) {
        instance.off('style.load', handleStyleLoad);
        instance.off('load', handleLoad);
        instance.off('sourcedata', handleSourceData);
        instance.off('webglcontextlost', handleWebglContextLost);
        instance.off('error', handleError);
        instance.off('movestart', handleMoveStart);
        instance.off('moveend', handleMoveEnd);
        instance.remove();
        instance = null;
      }
      mapRef.current = null;
    };
    // Initial center/zoom are applied once on open; theme updates are handled separately.
  }, [open]);

  // Synchronize light/dark MapLibre style when dashboard theme changes while open.
  useEffect(() => {
    if (!open || !mapRef.current || appliedThemeRef.current === theme) {
      return;
    }
    appliedThemeRef.current = theme;
    setMapLoadError(false);
    try {
      mapRef.current.setStyle(getMapStyleForTheme(theme));
    } catch (error: unknown) {
      if (import.meta.env.DEV) {
        console.error('[Luqma MapLibre setStyle failed]', error);
      }
      setMapLoadError(true);
    }
  }, [open, theme]);

  const flyTo = useCallback((coords: Coordinates, zoom: number) => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const currentCenter = map.getCenter();
    if (
      coordinatesNearlyEqual(
        { latitude: currentCenter.lat, longitude: currentCenter.lng },
        coords,
      ) &&
      Math.abs(map.getZoom() - zoom) < 0.01
    ) {
      return;
    }
    programmaticMoveRef.current = true;
    map.flyTo({
      center: [coords.longitude, coords.latitude],
      zoom,
      duration: 550,
    });
  }, []);

  const handleUseCurrentLocation = useCallback(async () => {
    if (pickerState.locating) {
      return;
    }
    const requestId = ++locateRequestIdRef.current;
    setPickerState((current) => ({ ...current, locating: true, error: null }));

    const result = await requestBrowserLocation();
    if (locateRequestIdRef.current !== requestId) {
      return;
    }

    if (result.ok) {
      const coords = { latitude: result.latitude, longitude: result.longitude };
      setPickerState((current) => applyGpsSuccess(current, coords));
      flyTo(coords, MAP_ZOOM.gps);
    } else {
      setPickerState((current) => applyGpsError(current, result.error));
    }
  }, [flyTo, pickerState.locating]);

  const handleRecenter = useCallback(() => {
    if (pickerState.gpsCoordinates) {
      const coords = pickerState.gpsCoordinates;
      setPickerState((current) => applyGpsSuccess(current, coords));
      flyTo(coords, MAP_ZOOM.gps);
      return;
    }
    if (savedCoordinates) {
      setPickerState((current) => ({
        ...current,
        latitude: savedCoordinates.latitude,
        longitude: savedCoordinates.longitude,
        source: 'saved',
        error: null,
      }));
      flyTo(savedCoordinates, MAP_ZOOM.saved);
      return;
    }
    void handleUseCurrentLocation();
  }, [flyTo, handleUseCurrentLocation, pickerState.gpsCoordinates, savedCoordinates]);

  const handleConfirm = () => {
    const draft = buildConfirmedLocationDraft(pickerState);
    if (!draft) {
      return;
    }
    onConfirm(draft);
    onClose();
  };

  if (!open) {
    return null;
  }

  const canConfirm = canConfirmMapSelection(pickerState);
  const badgeMeta = sourceBadgeMeta[pickerState.source];

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={styles.header}>
          <div>
            <h2 className={styles.title} id={titleId}>
              {t('map.dialogTitle')}
            </h2>
            <p className={styles.subtitle}>{t('map.dialogDescription')}</p>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label={t('dialog.close')}
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.mapStage}>
          <div
            ref={containerRef}
            className={styles.mapCanvas}
            aria-label={t('map.canvasAria')}
          />

          {/* Fixed Burgundy center pin while the map moves beneath it */}
          <div
            className={cx(styles.centerPin, isPanning && styles.centerPinLifted)}
            aria-hidden="true"
          >
            <span className={styles.pinHead}>
              <MapPin size={22} strokeWidth={2.2} />
            </span>
            <span className={styles.pinShadow} />
          </div>

          {mapLoading && (
            <div className={styles.mapOverlay} aria-live="polite">
              <span>{t('map.loadingMap')}</span>
            </div>
          )}

          {mapLoadError && (
            <div className={styles.mapErrorNotice} role="status">
              <AlertTriangle size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>{t('map.mapLoadFailed')}</span>
            </div>
          )}

          <div className={styles.floatingControls}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={pickerState.locating}
              disabled={pickerState.locating}
              icon={<LocateFixed size={14} strokeWidth={1.9} aria-hidden="true" />}
              onClick={() => void handleUseCurrentLocation()}
            >
              {pickerState.locating ? t('map.locating') : t('map.currentLocation')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={pickerState.locating}
              icon={<Crosshair size={14} strokeWidth={1.9} aria-hidden="true" />}
              onClick={handleRecenter}
              title={t('map.recenter')}
              aria-label={t('map.recenter')}
            >
              {t('map.recenter')}
            </Button>
          </div>

          <div className={styles.attribution}>{OPENFREEMAP_ATTRIBUTION}</div>
        </div>

        <div className={styles.footer}>
          {pickerState.error && (
            <div className={styles.geoError} role="alert">
              <AlertTriangle size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>{t(geoErrorKeys[pickerState.error])}</span>
            </div>
          )}

          <div className={styles.coordsBar}>
            <div className={styles.coordsInfo}>
              <div className={styles.sourceRow}>
                <Badge tone={badgeMeta.tone} dot>
                  {t(badgeMeta.key)}
                </Badge>
              </div>
              <div className={styles.coordsReadout} dir="ltr">
                <span>
                  {t('map.latitudeShort')}: <strong>{formatCoordinate(pickerState.latitude)}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t('map.longitudeShort')}: <strong>{formatCoordinate(pickerState.longitude)}</strong>
                </span>
              </div>
            </div>
          </div>

          {pickerState.source === 'fallback' && (
            <p className={styles.fallbackHint}>
              <Info size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{t('map.fallbackConfirmHint')}</span>
            </p>
          )}

          <p className={styles.draftOnlyNote}>
            <Info size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>{t('map.draftOnlyFootnote')}</span>
          </p>

          <div className={styles.actions}>
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              {t('store.cancelButton')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canConfirm}
              icon={<Check size={14} strokeWidth={2} aria-hidden="true" />}
              onClick={handleConfirm}
            >
              {t('map.confirmButton')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
