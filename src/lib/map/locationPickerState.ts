import type { GeolocationErrorCode } from './geolocation';
import {
  coordinatesNearlyEqual,
  isValidCoordinates,
  SOHAG_FALLBACK_COORDINATES,
  type Coordinates,
} from './maplibreConfig';

export type LocationSource = 'saved' | 'gps' | 'manual' | 'fallback';

export interface ConfirmedLocationDraft {
  latitude: number;
  longitude: number;
  source: Exclude<LocationSource, 'fallback'>;
}

export interface MapPickerState {
  latitude: number;
  longitude: number;
  source: LocationSource;
  gpsCoordinates: Coordinates | null;
  locating: boolean;
  error: GeolocationErrorCode | null;
}

/**
 * Initializes the map picker camera and selection state.
 * Priority: existing local draft -> saved server coordinates -> Sohag visual
 * fallback (marked explicitly as `fallback` so it is never silently saved).
 */
export function createInitialMapPickerState(
  saved: Coordinates | null,
  draft: ConfirmedLocationDraft | null,
): MapPickerState {
  if (draft && isValidCoordinates(draft.latitude, draft.longitude)) {
    return {
      latitude: draft.latitude,
      longitude: draft.longitude,
      source: draft.source,
      gpsCoordinates: draft.source === 'gps' ? { latitude: draft.latitude, longitude: draft.longitude } : null,
      locating: false,
      error: null,
    };
  }

  if (saved && isValidCoordinates(saved.latitude, saved.longitude)) {
    return {
      latitude: saved.latitude,
      longitude: saved.longitude,
      source: 'saved',
      gpsCoordinates: null,
      locating: false,
      error: null,
    };
  }

  return {
    latitude: SOHAG_FALLBACK_COORDINATES.latitude,
    longitude: SOHAG_FALLBACK_COORDINATES.longitude,
    source: 'fallback',
    gpsCoordinates: null,
    locating: false,
    error: null,
  };
}

/** Updates state after user finishes panning the map beneath the center pin. */
export function applyMapCenterMove(
  state: MapPickerState,
  center: Coordinates,
): MapPickerState {
  if (!isValidCoordinates(center.latitude, center.longitude)) {
    return state;
  }

  if (coordinatesNearlyEqual(state, center)) {
    return state;
  }

  return {
    ...state,
    latitude: center.latitude,
    longitude: center.longitude,
    source: 'manual',
    error: null,
  };
}

/** Updates state when browser GPS succeeds with valid coordinates. */
export function applyGpsSuccess(
  state: MapPickerState,
  coords: Coordinates,
): MapPickerState {
  if (!isValidCoordinates(coords.latitude, coords.longitude)) {
    return {
      ...state,
      locating: false,
      error: 'invalid-coordinates',
    };
  }

  return {
    ...state,
    latitude: coords.latitude,
    longitude: coords.longitude,
    source: 'gps',
    gpsCoordinates: { latitude: coords.latitude, longitude: coords.longitude },
    locating: false,
    error: null,
  };
}

/**
 * Records a GPS failure without replacing valid saved or manually selected
 * coordinates with null, zero, or fallback values.
 */
export function applyGpsError(
  state: MapPickerState,
  error: GeolocationErrorCode,
): MapPickerState {
  return {
    ...state,
    locating: false,
    error,
  };
}

/**
 * Fallback coordinates (Sohag) are visual starting points only and cannot be
 * confirmed as a store location until the owner moves the map or uses GPS.
 */
export function canConfirmMapSelection(state: MapPickerState): boolean {
  return (
    !state.locating &&
    state.source !== 'fallback' &&
    isValidCoordinates(state.latitude, state.longitude)
  );
}

export function buildConfirmedLocationDraft(
  state: MapPickerState,
): ConfirmedLocationDraft | null {
  if (!canConfirmMapSelection(state) || state.source === 'fallback') {
    return null;
  }

  return {
    latitude: Number(state.latitude.toFixed(6)),
    longitude: Number(state.longitude.toFixed(6)),
    source: state.source,
  };
}
