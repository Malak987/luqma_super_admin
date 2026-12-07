import { useEffect } from 'react';
import { useToast } from '../../../components/feedback/ToastContext';
import { useI18n } from '../../../i18n/context';
import { useStore } from '../../store/session/context';
import { setTableActive } from '../api/table.api';
import {
  expiredTimers,
  loadTableTimers,
  removeTableTimer,
  saveTableTimers,
} from '../domain/tableTimer';

/**
 * Background watcher: when a table's release countdown ends, the table is
 * re-activated on the backend (`PUT /api/Tables/SetActive/{id}` with
 * `isActive: true`) so it becomes available to everyone again — even if the
 * cashier is on another page when the timer finishes.
 */
export function TableTimerWatcher() {
  const { scope } = useStore();
  const { toast } = useToast();
  const { t } = useI18n();

  useEffect(() => {
    if (!scope) return;
    let cancelled = false;

    const tick = async () => {
      const expired = expiredTimers(loadTableTimers(), scope.storeId);
      for (const timer of expired) {
        if (cancelled) return;
        try {
          await setTableActive(scope, timer.tableId, true);
          saveTableTimers(removeTableTimer(loadTableTimers(), scope.storeId, timer.tableId));
          toast(t('tables.timerReleased'), 'success');
        } catch {
          // Backend rejected/failed — keep the timer and retry next tick.
        }
      }
    };

    void tick();
    const interval = window.setInterval(() => void tick(), 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [scope, toast, t]);

  return null;
}
