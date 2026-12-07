import { isValidCoordinates } from './maplibreConfig';

export type GeolocationErrorCode =
  | 'unsupported'
  | 'permission-denied'
  | 'position-unavailable'
  | 'timeout'
  | 'invalid-coordinates';

export type GeolocationResult =
  | { ok: true; latitude: number; longitude: number }
  | { ok: false; error: GeolocationErrorCode };

export interface GeolocationLike {
  getCurrentPosition: (
    successCallback: PositionCallback,
    errorCallback?: PositionErrorCallback | null,
    options?: PositionOptions,
  ) => void;
}

const DEFAULT_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 12_000,
  maximumAge: 0,
};

function mapPositionError(code: number): GeolocationErrorCode {
  if (code === 1) {
    return 'permission-denied';
  }
  if (code === 3) {
    return 'timeout';
  }
  return 'position-unavailable';
}

/**
 * Requests the browser's current GPS coordinates and normalizes all permission,
 * timeout, availability, and coordinate-validity outcomes safely.
 */
export function requestBrowserLocation(
  geolocationProvider?: GeolocationLike | null,
): Promise<GeolocationResult> {
  const provider =
    geolocationProvider !== undefined
      ? geolocationProvider
      : typeof navigator !== 'undefined'
        ? navigator.geolocation
        : null;

  if (!provider || typeof provider.getCurrentPosition !== 'function') {
    return Promise.resolve({ ok: false, error: 'unsupported' });
  }

  return new Promise<GeolocationResult>((resolve) => {
    try {
      provider.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords;
          if (!isValidCoordinates(latitude, longitude)) {
            resolve({ ok: false, error: 'invalid-coordinates' });
            return;
          }
          resolve({ ok: true, latitude, longitude });
        },
        (error) => {
          resolve({ ok: false, error: mapPositionError(error.code) });
        },
        DEFAULT_OPTIONS,
      );
    } catch {
      resolve({ ok: false, error: 'position-unavailable' });
    }
  });
}
