import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../../i18n/context';
import { formatNumber } from '../../../lib/format';
import { useToast } from '../../../components/feedback/ToastContext';
import { platformAudio } from '../../platform/audioManager';
import { platformOrderStore, type OrderStoreState } from '../../platform/orderStore';
import type { PlatformOrder } from '../domain/admin';
import styles from './Admin.module.css';

const AGE_LIMIT_MS = 10 * 60 * 1000;
const REPEAT_ALARM_MS = 45_000;

function storeName(order: PlatformOrder, locale: string): string {
  return (locale === 'ar' ? order.storeNameAr || order.storeNameEn : order.storeNameEn || order.storeNameAr) || '—';
}

function subscribeStore(listener: () => void): () => void {
  return platformOrderStore.subscribe(listener);
}

function getOrderStoreSnapshot(): OrderStoreState {
  return platformOrderStore.getSnapshot();
}

/**
 * Overdue pending-order banner. Reads the SHARED platform order store fed
 * by the centralized watcher/reconciliation — it issues no polling
 * requests of its own (the previous version downloaded up to 1,000 orders
 * every 30 seconds just to render this banner).
 */
export function OverdueOrderMonitor() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const state = useSyncExternalStore(subscribeStore, getOrderStoreSnapshot, getOrderStoreSnapshot);
  const alertedAtRef = useRef(new Map<string, number>());
  const [overdue, setOverdue] = useState<PlatformOrder[]>([]);

  useEffect(() => {
    const now = Date.now();
    const next = state.orders.filter((order) => {
      const created = order.createdAt ? Date.parse(order.createdAt) : NaN;
      return order.status === 'pending' && Number.isFinite(created) && now - created >= AGE_LIMIT_MS;
    });
    setOverdue(next);

    // Notify once per overdue order (grouped by the notification manager);
    // the audio manager owns any repeating alarm behavior.
    const fresh = next.filter((order) => {
      const last = alertedAtRef.current.get(order.id) ?? 0;
      return now - last >= REPEAT_ALARM_MS;
    });
    if (fresh.length > 0) {
      for (const order of fresh) alertedAtRef.current.set(order.id, now);
      const first = fresh[0];
      toast(
        t('admin.overdueOrderToast', {
          count: formatNumber(fresh.length, locale),
          store: storeName(first, locale),
          customer: first.customerName || t('orders.unknownCustomer'),
        }),
        'error',
      );
      platformAudio.playAlert('admin');
    }
    const activeIds = new Set(next.map((order) => order.id));
    for (const id of alertedAtRef.current.keys()) {
      if (!activeIds.has(id)) alertedAtRef.current.delete(id);
    }
  }, [state, toast, t, locale]);

  const openOrders = useCallback(() => navigate('/orders'), [navigate]);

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
      <button type="button" className={styles.overdueBannerLink} onClick={openOrders}>
        {t('admin.overdueOrderView')}
      </button>
    </section>
  );
}
