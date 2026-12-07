import { isApiEnvelope } from './envelope';
import { ApiError } from './errors';
import { apiRequest } from './client';
import { resolveAssetUrl } from './media';

function invalidUploadFile(): ApiError {
  return new ApiError('invalid-request', 'The selected file is invalid.');
}

/** Raster image types the backend accepts; SVG is excluded on purpose. */
export const ALLOWED_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

/** Sanity cap so a huge file is rejected before it leaves the browser. */
export const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;

export type ImageFileProblem = 'invalid-type' | 'too-large';

/**
 * Client-side upload guard (defense in depth — the backend validates too).
 * Rejects non-raster files such as SVG, which can carry script when it is
 * later served or opened directly, and oversized files.
 */
export function validateImageFile(file: unknown): ImageFileProblem | null {
  if (typeof File === 'undefined' || !(file instanceof File)) {
    return 'invalid-type';
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return 'invalid-type';
  }
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return 'too-large';
  }
  return null;
}

/**
 * Creates the documented multipart payload. Callers go through
 * `validateImageFile` first (raster types + size cap); the backend enforces
 * the same type rules authoritatively.
 */
export function createFileFormData(file: unknown): FormData {
  if (typeof File === 'undefined' || !(file instanceof File)) {
    throw invalidUploadFile();
  }

  const formData = new FormData();
  formData.append('File', file);
  return formData;
}

/**
 * Accepts only a well-formed http/https URL or clean relative image path.
 * Plain status messages (containing whitespace), protocol-relative URLs,
 * traversal segments, and non-http schemes are rejected so an existing valid
 * image path can never be overwritten with an invalid value.
 */
export function isUsableUploadedImagePath(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }

  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.includes('..')) {
    return false;
  }

  if (resolveAssetUrl(trimmed) === null) {
    return false;
  }

  if (/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  // Relative backend asset path (e.g. "/images/categories/foo.png" or "uploads/foo.png")
  return trimmed.startsWith('/') || trimmed.includes('/');
}

export function extractUploadedPath(response: unknown): string | undefined {
  if (!isApiEnvelope(response) || !response.isSucceeded) {
    return undefined;
  }

  const { data } = response;
  if (isUsableUploadedImagePath(data)) {
    return data.trim();
  }

  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    const candidate = record.imageUrl ?? record.iconUrl;
    if (isUsableUploadedImagePath(candidate)) {
      return candidate.trim();
    }
  }

  return undefined;
}

/**
 * Shared multipart transport for documented icon-upload endpoints.
 * Swagger documents the multipart `File` field with HTTP 200 and no response
 * schema. This helper appends exactly `File`, delegates Bearer handling to
 * `apiRequest`, honors failed envelopes, and returns a path only when a
 * succeeded envelope explicitly carries a validated image path — never
 * fabricating an image URL or overwriting an existing image with invalid data.
 */
export async function uploadMultipartFile(
  path: string,
  file: unknown,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (validateImageFile(file) !== null) {
    throw invalidUploadFile();
  }
  const response = await apiRequest<unknown>(path, {
    method: 'POST',
    body: createFileFormData(file),
    signal,
  });

  if (isApiEnvelope(response) && response.isSucceeded === false) {
    throw new ApiError('business', 'File upload failed.');
  }

  return extractUploadedPath(response);
}
