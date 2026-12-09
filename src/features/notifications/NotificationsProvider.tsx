import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useToast } from '../../components/feedback/ToastContext';
import { useI18n } from '../../i18n/context';
import { formatCurrency } from '../../lib/format';
import { getOrders } from '../orders/api/order.api';
import { searchDisplayId, type Order } from '../orders/domain/order';
import type { OrderStatus } from '../orders/domain/orderStatus';
import { useStore } from '../store/session/context';
import { playNewOrderSound, playReadySound, unlockAlertAudio } from './sound';

import {
  NotificationsContext,
  type DashboardNotification,
  type DashboardNotificationKind,
  type NotificationsContextValue,
} from './context';

const POLL_MS = 15_000;
const MAX_NOTIFICATIONS = 30;
const MAX_KNOWN_IDS = 300;

function storageKey(prefix: string, storeId: string): string {
  return `luqma.${prefix}.${storeId}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode etc. — notifications stay in memory.
  }
}

function toNotification(kind: DashboardNotificationKind, order: Order): DashboardNotification {
  return {
    id: `${kind}:${order.id}`,
    kind,
    orderId: order.id,
    orderRef: searchDisplayId(order),
    customerName: order.customerName,
    total: order.total,
    createdAt: Date.now(),
    read: false,
  };
}

/**
 * Real dashboard notifications. Polls the Owner's own orders every 15s:
 * a brand-new Pending order fires the loud alert sound plus a toast, and an
 * order that just became Ready raises a softer alert. Only important,
 * actionable events are raised — no decorative feed. State persists per
 * restaurant in localStorage; the first poll after sign-in baselines the
 * existing orders (surfacing still-pending ones without blasting sound).
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { scope } = useStore();
  const { toast } = useToast();
  const { t, locale } = useI18n();
  const storeId = scope?.storeId ?? null;

  const [notifications, setNotifications] = useState<DashboardNotification[]>([]);
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('luqma.alertSound') !== '0';
    } catch {
      return true;
    }
  });
  const [backgroundNotificationsEnabled, setBackgroundNotificationsEnabledState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('luqma.backgroundAlerts') === '1';
    } catch {
      return false;
    }
  });
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(
    () => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );

  const knownIdsRef = useRef<Set<string>>(new Set());
  const statusRef = useRef<Map<string, OrderStatus>>(new Map());
  const baselinedRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  // Unlock WebAudio on the first genuine user interaction.
  useEffect(() => {
    const unlock = () => unlockAlertAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // (Re)load persisted state whenever the verified store changes.
  useEffect(() => {
    baselinedRef.current = false;
    statusRef.current = new Map();
    if (!storeId) {
      knownIdsRef.current = new Set();
      setNotifications([]);
      return;
    }
    knownIdsRef.current = new Set(readJson<string[]>(storageKey('knownOrders', storeId), []));
    setNotifications(readJson<DashboardNotification[]>(storageKey('notifications', storeId), []));
  }, [storeId]);

  const persistNotifications = useCallback(
    (next: DashboardNotification[]) => {
      if (storeId) writeJson(storageKey('notifications', storeId), next.slice(0, MAX_NOTIFICATIONS));
    },
    [storeId],
  );

  const poll = useCallback(async () => {
    if (!scope || !storeId) return;
    let page;
    try {
      page = await getOrders(scope, { pageNumber: 1, pageSize: 20 }, undefined, { enrich: false });
    } catch {
      return; // Transient failure — next tick retries silently.
    }
    const orders = page.orders;
    const known = knownIdsRef.current;
    const isBaseline = !baselinedRef.current;
    baselinedRef.current = true;

    const fresh: DashboardNotification[] = [];
    let hasNewPending = false;
    let hasNewReady = false;

    for (const order of orders) {
      const previousStatus = statusRef.current.get(order.id);
      if (!known.has(order.id)) {
        known.add(order.id);
        if (order.status === 'pending') {
          fresh.push(toNotification('new-order', order));
          if (!isBaseline) hasNewPending = true;
        }
      } else if (previousStatus && previousStatus !== 'ready' && order.status === 'ready') {
        fresh.push(toNotification('ready-order', order));
        hasNewReady = true;
      }
      statusRef.current.set(order.id, order.status);
    }

    // Seed the status map on baseline so later Ready transitions are seen.
    if (isBaseline) {
      for (const order of orders) statusRef.current.set(order.id, order.status);
    }

    writeJson(storageKey('knownOrders', storeId), [...known].slice(-MAX_KNOWN_IDS));

    if (fresh.length > 0) {
      setNotifications((current) => {
        const merged = [
          ...fresh,
          ...current.filter((item) => !fresh.some((f) => f.id === item.id)),
        ].slice(0, MAX_NOTIFICATIONS);
        persistNotifications(merged);
        return merged;
      });
    }

    if (hasNewPending) {
      if (soundEnabledRef.current) playNewOrderSound();
      const newest = fresh.find((item) => item.kind === 'new-order');
      if (newest) {
        const body = `${newest.customerName || t('orders.unknownCustomer')} · ${formatCurrency(newest.total, locale)}`;
        toast(`${t('notifications.newOrder')} · ${body}`, 'info');
        if (backgroundNotificationsEnabled && document.visibilityState !== 'visible' && notificationPermission === 'granted') {
          try {
            const alert = new Notification(t('notifications.newOrder'), { body, icon: '/favicon.png', tag: newest.id });
            alert.onclick = () => { window.focus(); alert.close(); };
          } catch { /* The browser may suppress system notifications. */ }
        }
      }
    } else if (hasNewReady) {
      if (soundEnabledRef.current) playReadySound();
      const newest = fresh.find((item) => item.kind === 'ready-order');
      if (newest && backgroundNotificationsEnabled && document.visibilityState !== 'visible' && notificationPermission === 'granted') {
        try {
          const alert = new Notification(t('notifications.readyOrder'), {
            body: `${t('orders.orderId')} ${newest.orderRef}`,
            icon: '/favicon.png',
            tag: newest.id,
          });
          alert.onclick = () => { window.focus(); alert.close(); };
        } catch { /* The browser may suppress system notifications. */ }
      }
    }
  }, [scope, storeId, persistNotifications, toast, t, locale, backgroundNotificationsEnabled, notificationPermission]);

  useEffect(() => {
    if (!scope) return;
    void poll();
    const interval = window.setInterval(() => void poll(), POLL_MS);
    return () => window.clearInterval(interval);
  }, [scope, poll]);

  const markRead = useCallback(
    (id: string) => {
      setNotifications((current) => {
        const next = current.map((item) => (item.id === id ? { ...item, read: true } : item));
        persistNotifications(next);
        return next;
      });
    },
    [persistNotifications],
  );

  const markAllRead = useCallback(() => {
    setNotifications((current) => {
      const next = current.map((item) => ({ ...item, read: true }));
      persistNotifications(next);
      return next;
    });
  }, [persistNotifications]);

  const setBackgroundNotificationsEnabled = useCallback(async (enabled: boolean): Promise<boolean> => {
    if (!enabled) {
      setBackgroundNotificationsEnabledState(false);
      try { window.localStorage.setItem('luqma.backgroundAlerts', '0'); } catch { /* ignore */ }
      return true;
    }
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported');
      return false;
    }
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    setNotificationPermission(permission);
    const permitted = permission === 'granted';
    setBackgroundNotificationsEnabledState(permitted);
    try { window.localStorage.setItem('luqma.backgroundAlerts', permitted ? '1' : '0'); } catch { /* ignore */ }
    return permitted;
  }, []);

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundEnabledState(enabled);
    soundEnabledRef.current = enabled;
    try {
      window.localStorage.setItem('luqma.alertSound', enabled ? '1' : '0');
    } catch {
      // Ignore storage failures.
    }
    if (enabled) {
      unlockAlertAudio();
      playReadySound();
    }
  }, []);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      unreadCount: notifications.filter((item) => !item.read).length,
      soundEnabled,
      setSoundEnabled,
      backgroundNotificationsEnabled,
      setBackgroundNotificationsEnabled,
      notificationPermission,
      markRead,
      markAllRead,
    }),
    [notifications, soundEnabled, setSoundEnabled, backgroundNotificationsEnabled, setBackgroundNotificationsEnabled, notificationPermission, markRead, markAllRead],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
