import { isEmptyUuid, isUuid } from '../../../lib/uuid';

/**
 * Super Admin console gate: the platform owner roles only. The backend
 * restricts platform operations to `Admin,SuperAdmin` (see
 * docs/api/luqma-contract.md); Owners and Customers are rejected here and
 * must use their own apps. This is a UX gate — the API stays authoritative.
 */
export const ALLOWED_ROLES = ['SuperAdmin', 'Admin'] as const;
export type DashboardRole = (typeof ALLOWED_ROLES)[number];

export type AuthFailureReason =
  | 'invalid-credentials'
  | 'role-not-allowed'
  | 'missing-store-id'
  | 'invalid-response'
  | 'network'
  | 'timeout'
  | 'server'
  | 'unauthorized'
  | 'forbidden'
  | 'expired'
  | 'invalid-session'
  | 'unknown';

export const AUTH_FAILURE_REASONS: readonly AuthFailureReason[] = [
  'invalid-credentials',
  'role-not-allowed',
  'missing-store-id',
  'invalid-response',
  'network',
  'timeout',
  'server',
  'unauthorized',
  'forbidden',
  'expired',
  'invalid-session',
  'unknown',
];

export function isAuthFailureReason(value: unknown): value is AuthFailureReason {
  return typeof value === 'string' && AUTH_FAILURE_REASONS.includes(value as AuthFailureReason);
}

export class AuthError extends Error {
  readonly reason: AuthFailureReason;

  constructor(reason: AuthFailureReason) {
    super(reason);
    this.name = 'AuthError';
    this.reason = reason;
  }
}

export interface SessionUser {
  userId: string;
  userName: string;
  role: DashboardRole;
}

export interface Session {
  token: string;
  expiresAt: string;
  storeId: string;
  user: SessionUser;
}

export type AccessDecision =
  | { kind: 'allow' }
  | { kind: 'login' }
  | { kind: 'expired' }
  | { kind: 'forbidden' }
  | { kind: 'missing-store-id' };

export function isAllowedRole(role: unknown): role is DashboardRole {
  return role === 'SuperAdmin' || role === 'Admin';
}

export function parseExpiresAt(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isSessionExpired(session: Session, now = Date.now()): boolean {
  const expiresAt = parseExpiresAt(session.expiresAt);
  return expiresAt === null || expiresAt <= now;
}

/**
 * Validates the documented Login `data` object before any authenticated state
 * is created. Missing, empty, malformed, and unsupported roles or missing
 * Store IDs are rejected safely.
 */
export function createSessionFromLogin(data: unknown, now = Date.now()): Session {
  if (!data || typeof data !== 'object') {
    throw new AuthError('invalid-response');
  }

  const candidate = data as Record<string, unknown>;
  if (!isAllowedRole(candidate.role)) {
    throw new AuthError('role-not-allowed');
  }

  const { userId, userName, token, expiresAt, storeId } = candidate;
  if (
    typeof userId !== 'string' ||
    userId.trim() === '' ||
    typeof userName !== 'string' ||
    userName.trim() === '' ||
    typeof token !== 'string' ||
    token.trim() === ''
  ) {
    throw new AuthError('invalid-response');
  }

  const expiry = parseExpiresAt(expiresAt);
  if (expiry === null || expiry <= now) {
    throw new AuthError('invalid-response');
  }

  // The Super Admin is platform-wide and owns no single restaurant: a
  // storeId is neither expected nor required. It is kept only when the
  // backend happens to return a valid one, and never used for scoping.
  const scopedStoreId =
    typeof storeId === 'string' && isUuid(storeId) && !isEmptyUuid(storeId)
      ? storeId.trim()
      : '';

  return {
    token,
    expiresAt: new Date(expiry).toISOString(),
    storeId: scopedStoreId,
    user: {
      userId,
      userName,
      role: candidate.role,
    },
  };
}

export function decideAccess(session: Session | null, now = Date.now()): AccessDecision {
  if (!session) {
    return { kind: 'login' };
  }
  if (isSessionExpired(session, now)) {
    return { kind: 'expired' };
  }
  if (!isAllowedRole(session.user.role)) {
    return { kind: 'forbidden' };
  }
  // Platform-wide console: no per-store scope is required for access.
  return { kind: 'allow' };
}


/** Allows only internal dashboard paths as post-login return targets. */
export function safeReturnPath(value: unknown): string {
  if (
    typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/login')
  ) {
    return value;
  }
  return '/';
}
