import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MAX_TABLE_TIMER_MINUTES,
  activeTimerFor,
  createTableTimer,
  loadTableTimers,
  removeTableTimer,
  saveTableTimers,
  upsertTableTimer,
  type TableReleaseTimer,
} from '../domain/tableTimer';

/**
 * Live view over the persisted table release timers of one restaurant.
 * Re-reads storage every second so the countdown stays in sync across the
 * Orders page, the Tables page, and the background release watcher.
 */
export function useTableTimers(storeId: string | null | undefined) {
  const [timers, setTimers] = useState<TableReleaseTimer[]>(() => loadTableTimers());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(Date.now());
      setTimers(loadTableTimers());
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  const startTimer = useCallback(
    (tableId: string, orderId: string, durationMinutes: number) => {
      if (!storeId) return null;
      const timer = createTableTimer(storeId, tableId, orderId, durationMinutes);
      const next = upsertTableTimer(loadTableTimers(), timer);
      saveTableTimers(next);
      setTimers(next);
      return timer;
    },
    [storeId],
  );

  const extendTimer = useCallback(
    (tableId: string, extraMinutes: number) => {
      if (!storeId) return;
      const current = loadTableTimers();
      const existing = activeTimerFor(current, storeId, tableId);
      if (!existing) return;
      const cap = existing.startedAt + MAX_TABLE_TIMER_MINUTES * 60_000;
      const endsAt = Math.min(
        existing.endsAt + Math.max(1, Math.round(extraMinutes)) * 60_000,
        cap,
      );
      const extended: TableReleaseTimer = {
        ...existing,
        endsAt,
        durationMinutes: Math.max(
          existing.durationMinutes,
          Math.round((endsAt - existing.startedAt) / 60_000),
        ),
      };
      const next = upsertTableTimer(current, extended);
      saveTableTimers(next);
      setTimers(next);
    },
    [storeId],
  );

  const cancelTimer = useCallback(
    (tableId: string) => {
      if (!storeId) return;
      const next = removeTableTimer(loadTableTimers(), storeId, tableId);
      saveTableTimers(next);
      setTimers(next);
    },
    [storeId],
  );

  const timerFor = useCallback(
    (tableId: string): TableReleaseTimer | null =>
      storeId ? activeTimerFor(timers, storeId, tableId, now) : null,
    [timers, storeId, now],
  );

  return useMemo(
    () => ({ timers, now, startTimer, extendTimer, cancelTimer, timerFor }),
    [timers, now, startTimer, extendTimer, cancelTimer, timerFor],
  );
}
