import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../../i18n/context';
import { formatNumber } from '../../../lib/format';
import { useToast } from '../../../components/feedback/ToastContext';
import { playNewOrderSound, unlockAlertAudio } from '../../notifications/sound';
import { getRecentPlatformOrders } from '../api/admin.api';
import type { PlatformOrder } from '../domain/admin';
import styles from './Admin.module.css';

const AGE_LIMIT_MS = 10 * 60 * 1000;
const POLL_MS = 30_000;
const REPEAT_ALARM_MS = 45_000;

function storeName(order: PlatformOrder, locale: string): string {
  return (locale === 'ar' ? order.storeNameAr || order.storeNameEn : order.storeNameEn || order.storeNameAr) || '—';
}

export function OverdueOrderMonitor() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [overdue, setOverdue] = useState<PlatformOrder[]>([]);
  const alertedAtRef = useRef(new Map<string, number>());

  const poll = useCallback(async () => {
    try {
      // Pull recent pages platform-wide, not only the currently selected restaurant.
      const orders = await getRecentPlatformOrders(1000);
      const now = Date.now();
      const next = orders.filter((order) => {
        const created = order.createdAt ? Date.parse(order.createdAt) : NaN;
        return order.status === 'pending' && Number.isFinite(created) && now - created >= AGE_LIMIT_MS;
      });
      setOverdue(next);

      const shouldAlarm = next.filter((order) => {
        const last = alertedAtRef.current.get(order.id) ?? 0;
        return now - last >= REPEAT_ALARM_MS;
      });
      if (shouldAlarm.length) {
        for (const order of shouldAlarm) alertedAtRef.current.set(order.id, now);
        playNewOrderSound();
        const first = shouldAlarm[0];
        const store = storeName(first, locale);
        toast(
          t('admin.overdueOrderToast', {
            count: formatNumber(shouldAlarm.length, locale),
            store,
            customer: first.customerName || t('orders.unknownCustomer'),
          }),
          'error',
        );
      }
      const activeIds = new Set(next.map((order) => order.id));
      for (const id of alertedAtRef.current.keys()) {
        if (!activeIds.has(id)) alertedAtRef.current.delete(id);
      }
    } catch {
      // Keep the last known warning visible and retry at the next interval.
    }
  }, [locale, t, toast]);

  useEffect(() => {
    const unlock = () => unlockAlertAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.clearInterval(timer);
    };
  }, [poll]);

  if (!overdue.length) return null;
  const uniqueStores = [...new Set(overdue.map((order) => storeName(order, locale)))];
  const examples = uniqueStores.slice(0, 3).join('، ');
  const remaining = uniqueStores.length - Math.min(uniqueStores.length, 3);
  const storesSummary = remaining > 0 ? `${examples} + ${formatNumber(remaining, locale)}` : examples;

  return (
    <section className={styles.overdueBanner} role="alert" aria-live="assertive">
      <AlertTriangle className={styles.overdueBannerIcon} size={22} strokeWidth={2.5} aria-hidden="true" />
      <div className={styles.overdueBannerCopy}>
        <p className={styles.overdueBannerTitle}>
          {t('admin.overdueOrderTitle', { count: formatNumber(overdue.length, locale) })}
        </p>
        <p className={styles.overdueBannerText}>
          {t('admin.overdueOrderStores', { stores: storesSummary })}
        </p>
      </div>
      <button type="button" className={styles.overdueBannerLink} onClick={() => navigate('/orders')}>
        {t('admin.overdueOrderView')}
      </button>
    </section>
  );
}
