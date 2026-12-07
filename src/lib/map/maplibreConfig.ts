import type { StyleSpecification } from 'maplibre-gl';
import luqmaDarkStyle from '../../assets/map-styles/luqma_dark.json';
import luqmaLightStyle from '../../assets/map-styles/luqma_light.json';
import type { Theme } from '../../theme/context';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/**
 * Initial visual fallback center (Sohag, Egypt) used ONLY when a store has no
 * saved coordinates. Never treat these fallback coordinates as a confirmed
 * store location or silently persist them.
 */
export const SOHAG_FALLBACK_COORDINATES: Readonly<Coordinates> = {
  latitude: 26.56,
  longitude: 31.69,
};

export const MAP_ZOOM = {
  saved: 16,
  gps: 17,
  fallback: 14.5,
  min: 3,
  max: 18,
} as const;

/** Minimum coordinate delta (~11 cm) before treating a map pan as a new manual selection. */
export const MAP_MOVE_EPSILON = 0.000001;

/** Required attribution for OpenFreeMap / OpenMapTiles / OpenStreetMap data. */
export const OPENFREEMAP_ATTRIBUTION =
  '© OpenFreeMap © OpenMapTiles · Data © OpenStreetMap contributors';

export function isValidCoordinates(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): boolean {
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return false;
  }

  // (0, 0) represents an unset location in the Luqma backend.
  if (latitude === 0 && longitude === 0) {
    return false;
  }

  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

export function coordinatesNearlyEqual(
  a: Coordinates,
  b: Coordinates,
  epsilon = MAP_MOVE_EPSILON,
): boolean {
  return (
    Math.abs(a.latitude - b.latitude) < epsilon &&
    Math.abs(a.longitude - b.longitude) < epsilon
  );
}

export function formatCoordinate(value: number): string {
  return value.toFixed(6);
}

export function isValidMapStyle(style: unknown): style is StyleSpecification {
  if (!style || typeof style !== 'object') {
    return false;
  }
  const candidate = style as Record<string, unknown>;
  return (
    candidate.version === 8 &&
    typeof candidate.sources === 'object' &&
    candidate.sources !== null &&
    'openmaptiles' in (candidate.sources as Record<string, unknown>) &&
    Array.isArray(candidate.layers) &&
    candidate.layers.length > 0
  );
}

export function getMapStyleForTheme(theme: Theme): StyleSpecification {
  const style = theme === 'dark' ? luqmaDarkStyle : luqmaLightStyle;
  return style as unknown as StyleSpecification;
}
