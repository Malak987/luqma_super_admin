/**
 * Table release timers (frontend-held, per restaurant + table).
 *
 * Backend truth: a table becomes unavailable when a dine-in order for it is
 * confirmed (the orders cubit calls `PUT /api/Tables/SetActive/{id}` with
 * `isActive: false`). There is no backend "occupied until" field, so the
 * 30-minute cool-down after delivery is tracked here (localStorage), shown
 * as a countdown, and when it ends the dashboard re-activates the table on
 * the backend (`isActive: true`) so it becomes available to everyone again.
 */
export interface TableReleaseTimer {
  storeId: string;
  tableId: string;
  orderId: string;
  startedAt: number;
  endsAt: number;
  durationMinutes: number;
}

const STORAGE_KEY = 'luqma.tableTimers.v1';

/** A table may be held for at most two hours. */
export const MAX_TABLE_TIMER_MINUTES = 120;

export function createTableTimer(
  storeId: string,
  tableId: string,
  orderId: string,
  durationMinutes: number,
  now = Date.now(),
): TableReleaseTimer {
  const minutes = Math.min(MAX_TABLE_TIMER_MINUTES, Math.max(1, Math.round(durationMinutes)));
  return {
    storeId,
    tableId,
    orderId,
    startedAt: now,
    endsAt: now + minutes * 60_000,
    durationMinutes: minutes,
  };
}

export function loadTableTimers(storage: Pick<Storage, 'getItem'> | null = safeStorage()): TableReleaseTimer[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TableReleaseTimer =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as TableReleaseTimer).storeId === 'string' &&
        typeof (item as TableReleaseTimer).tableId === 'string' &&
        typeof (item as TableReleaseTimer).endsAt === 'number',
    );
  } catch {
    return [];
  }
}

export function saveTableTimers(
  timers: readonly TableReleaseTimer[],
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(timers.slice(-50)));
  } catch {
    // Storage may be unavailable (private mode); timers stay in-memory.
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Inserts or replaces the timer for one table of one store. */
export function upsertTableTimer(
  timers: readonly TableReleaseTimer[],
  timer: TableReleaseTimer,
): TableReleaseTimer[] {
  return [
    ...timers.filter(
      (item) => !(item.storeId === timer.storeId && item.tableId === timer.tableId),
    ),
    timer,
  ];
}

export function removeTableTimer(
  timers: readonly TableReleaseTimer[],
  storeId: string,
  tableId: string,
): TableReleaseTimer[] {
  return timers.filter((item) => !(item.storeId === storeId && item.tableId === tableId));
}

export function activeTimerFor(
  timers: readonly TableReleaseTimer[],
  storeId: string,
  tableId: string,
  now = Date.now(),
): TableReleaseTimer | null {
  return (
    timers.find(
      (item) => item.storeId === storeId && item.tableId === tableId && item.endsAt > now,
    ) ?? null
  );
}

export function expiredTimers(
  timers: readonly TableReleaseTimer[],
  storeId: string,
  now = Date.now(),
): TableReleaseTimer[] {
  return timers.filter((item) => item.storeId === storeId && item.endsAt <= now);
}

export function remainingMs(timer: TableReleaseTimer, now = Date.now()): number {
  return Math.max(0, timer.endsAt - now);
}

/** `mm:ss`, or `h:mm:ss` when an hour or more remains. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
