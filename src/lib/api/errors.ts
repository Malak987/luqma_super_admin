export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'http'
  | 'unauthorized'
  | 'forbidden'
  | 'invalid-response'
  | 'business'
  | 'invalid-request'
  | 'ownership-unverified'
  | 'aborted'
  | 'unknown';

/**
 * Safe, normalized error metadata. Response bodies, tokens, passwords, and
 * server stack traces are deliberately never attached to this error.
 */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  /** Parsed `Retry-After` hint (ms) when the server answered HTTP 429. */
  readonly retryAfterMs?: number;

  constructor(kind: ApiErrorKind, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}
