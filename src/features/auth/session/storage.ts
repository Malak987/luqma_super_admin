import { isEmptyUuid, isUuid } from '../../../lib/uuid';
import type { AuthFailureReason, Session } from '../domain/session';
import { isAllowedRole, isSessionExpired } from '../domain/session';

export const SESSION_STORAGE_KEY = 'luqma.session';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LoadedSession {
  session: Session | null;
  reason: AuthFailureReason | null;
}

interface StoredSessionBase {
  token: string;
  expiresAt: string;
  storeId?: unknown;
  user: {
    userId: string;
    userName: string;
    role: string;
  };
}

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return window.sessionStorage;
}

function isBaseSessionShape(value: unknown): value is StoredSessionBase {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  const user = candidate.user;
  if (!user || typeof user !== 'object') {
    return false;
  }
  const userRecord = user as Record<string, unknown>;
  return (
    typeof candidate.token === 'string' &&
    candidate.token.trim() !== '' &&
    typeof candidate.expiresAt === 'string' &&
    typeof userRecord.userId === 'string' &&
    userRecord.userId.trim() !== '' &&
    typeof userRecord.userName === 'string' &&
    userRecord.userName.trim() !== '' &&
    typeof userRecord.role === 'string' &&
    userRecord.role.trim() !== ''
  );
}

/**
 * Only the access token, expiry, Login Store ID, and non-sensitive identity
 * fields are stored together under one session key. Passwords are never
 * persisted. sessionStorage is readable by JavaScript and is not equivalent to
 * an HttpOnly cookie; the backend remains authoritative.
 */
export function storeSession(session: Session, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) {
    return;
  }
  storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function clearStoredSession(storage: StorageLike | null = defaultStorage()): void {
  storage?.removeItem(SESSION_STORAGE_KEY);
}

export function loadStoredSession(
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): LoadedSession {
  if (!storage) {
    return { session: null, reason: null };
  }

  const raw = storage.getItem(SESSION_STORAGE_KEY);
  if (!raw) {
    return { session: null, reason: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearStoredSession(storage);
    return { session: null, reason: 'invalid-session' };
  }

  if (!isBaseSessionShape(parsed)) {
    clearStoredSession(storage);
    return { session: null, reason: 'invalid-session' };
  }

  if (!isAllowedRole(parsed.user.role)) {
    clearStoredSession(storage);
    return { session: null, reason: 'role-not-allowed' };
  }

  // Super Admin sessions are platform-wide: storeId is optional and is
  // only preserved when it is a real UUID.
  const rawStoreId = parsed.storeId;
  const candidateSession: Session = {
    token: parsed.token,
    expiresAt: parsed.expiresAt,
    storeId:
      typeof rawStoreId === 'string' && isUuid(rawStoreId) && !isEmptyUuid(rawStoreId)
        ? rawStoreId.trim()
        : '',
    user: {
      userId: parsed.user.userId,
      userName: parsed.user.userName,
      role: parsed.user.role,
    },
  };

  if (isSessionExpired(candidateSession, now)) {
    clearStoredSession(storage);
    return { session: null, reason: 'expired' };
  }

  return { session: candidateSession, reason: null };
}
