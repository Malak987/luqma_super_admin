import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { appCache } from '../../lib/cache/swrCache';
import { apiRequest } from '../../lib/api/client';
import { useI18n } from '../../i18n/context';
import type { TranslationKey } from '../../i18n/en';
import { useToast } from '../../components/feedback/ToastContext';
import { useSession } from '../auth/session/context';
import { parseAdminUser, type AdminUser } from '../admin/domain/admin';
import { isApiEnvelope } from '../../lib/api/envelope';
import {
  confirmUserPhoneNumber,
  getPlatformOrders,
  getUserByIdAdmin,
} from '../admin/api/admin.api';
import type { OrderStatus } from '../orders/domain/orderStatus';
import { OrderWatcher, type OrderWatcherStats } from './orderWatcher';
import { reconcileActiveOrders } from './orderReconcile';
import { platformOrderStore, type OrderEvent } from './orderStore';
import { CustomerWatcher, type CustomerAutomationSettings, type CustomerWatcherStats, type ReviewQueueEntry, type ApprovalAuditEntry } from './customerWatcher';
import {
  PlatformBus,
  acquireLeadership,
  publishPlatformMessage,
  setPlatformBus,
  type LeadershipHandle,
  type PlatformMessage,
} from './crossTab';
import {
  isSafeNotificationRoute,
  platformNotifications,
  type NotifyInput,
  type PlatformNotification,
} from './notificationsManager';
import { platformAudio } from './audioManager';
import { PlatformRuntimeContext, type PlatformRuntimeValue } from './context';

/**
 * Platform runtime — starts ALL centralized frontend automation after a
 * successful Super Admin authentication and stops it immediately when the
 * session ends:
 *
 * - one platform-wide order watcher (5s cadence, leader tab),
 * - active-order reconciliation (≈30s, leader tab),
 * - one customer approval watcher (60s eligibility monitor, leader tab),
 * - the global notification manager + native notifications + tab title,
 * - the centralized audio manager (single sound-playing tab),
 * - cross-tab coordination with strict session-fingerprint isolation,
 * - network/browser lifecycle reconciliation (online, resume, bfcache).
 */

const RECONCILE_INTERVAL_MS = 30_000;
const FOCUS_MIN_AGE_MS = 5_000;

function parseServerTimestamp(value: unknown): number | null {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

export function PlatformRuntimeProvider({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const { session } = useSession();
  const navigate = useNavigate();

  const authenticated = session !== null;
  const sessionKey = session ? `${session.user.userId}:${session.user.role}` : '';
  const fingerprint = session ? session.user.userId : null;

  // Refs so long-lived listeners/timers never capture stale closures.
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const fingerprintRef = useRef(fingerprint);
  fingerprintRef.current = fingerprint;
  const leaderRef = useRef(false);
  const mirrorInvalidationRef = useRef(false);
  const syncErrorNotifiedRef = useRef(false);
  const reconcilingRef = useRef(false);

  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [isLeader, setIsLeader] = useState(false);
  const [leaderMode, setLeaderMode] = useState<LeadershipHandle['mode'] | 'none'>('none');
  const [orderStats, setOrderStats] = useState<OrderWatcherStats>(() => ({
    phase: 'stopped',
    polls: 0,
    requests: 0,
    lastPollAt: null,
    nextPollAt: null,
    consecutiveFailures: 0,
    lastComplete: true,
    lastWarnings: [],
    lastDurationMs: null,
  }));
  const [customerStats, setCustomerStats] = useState<CustomerWatcherStats>(() => ({
    running: false,
    checks: 0,
    requests: 0,
    lastCheckAt: null,
    nextCheckAt: null,
    queueCount: 0,
    backlogCount: 0,
    unknownStatusCount: 0,
    missingTimestampCount: 0,
    approvedCount: 0,
    failedCount: 0,
    serverSkewMs: null,
  }));
  const [customerQueue, setCustomerQueue] = useState<ReviewQueueEntry[]>([]);
  const [approvalSettings, setApprovalSettings] = useState<CustomerAutomationSettings>(() => ({
    enabled: false,
    dryRun: true,
    waitMinutes: 10,
    paused: false,
    backlogCutoffMs: null,
  }));
  const [approvalAudit, setApprovalAudit] = useState<ApprovalAuditEntry[]>([]);
  const [notificationState, setNotificationState] = useState(() =>
    platformNotifications.getState(),
  );

  /* ------------------------- shared helpers --------------------------- */

  const notifyAndShare = useCallback((input: NotifyInput): PlatformNotification | null => {
    const entry = platformNotifications.notify(input);
    if (entry) {
      publishPlatformMessage({ type: 'notifications', payload: entry });
    }
    return entry;
  }, []);

  const handleOrderEvents = useCallback(
    (events: readonly OrderEvent[]) => {
      if (events.length === 0) return;
      // Cross-tab: other tabs apply the same (idempotent) events.
      publishPlatformMessage({ type: 'orders-delta', payload: events });

      const inputs: NotifyInput[] = [];
      let hasNewOrder = false;
      let hasCancel = false;
      for (const event of events) {
        const storeName =
          (localeRef.current === 'ar'
            ? event.order.storeNameAr || event.order.storeNameEn
            : event.order.storeNameEn || event.order.storeNameAr) || '';
        if (event.kind === 'new') {
          hasNewOrder = true;
          inputs.push({
            category: 'order-new',
            dedupKey: event.order.id,
            titleKey: 'notify.orderNew.title',
            bodyKey: 'notify.orderNew.body',
            params: storeName ? { store: storeName } : undefined,
            route: '/orders',
            severity: 'info',
          });
        } else if (event.kind === 'cancelled') {
          hasCancel = true;
          inputs.push({
            category: 'order-cancelled',
            dedupKey: event.order.id,
            titleKey: 'notify.orderCancelled.title',
            bodyKey: 'notify.orderCancelled.body',
            params: storeName ? { store: storeName } : undefined,
            route: '/orders',
            severity: 'warning',
          });
        } else if (event.kind === 'status' && event.order.status === 'delivered') {
          inputs.push({
            category: 'order-status',
            dedupKey: event.order.id,
            titleKey: 'notify.orderDelivered.title',
            bodyKey: 'notify.orderDelivered.body',
            params: storeName ? { store: storeName } : undefined,
            route: '/orders',
            severity: 'info',
          });
        }
      }
      if (inputs.length > 0) platformNotifications.notifyMany(inputs);

      // Audio: repeating alarm for new orders; one-shot admin cue for
      // cancellations. Registrations/approvals never reach this path.
      if (hasNewOrder) platformAudio.playAlert('order');
      else if (hasCancel) platformAudio.playAlert('admin');

      // In-app toast for the most actionable event of the batch.
      const newest = inputs.find((input) => input.category === 'order-new');
      if (newest) {
        toastRef.current(
          `${tRef.current('notify.orderNew.title')} · ${tRef.current(newest.bodyKey as TranslationKey, newest.params)}`,
          'info',
        );
      }
    },
    [],
  );

  const handleCustomerEvent = useCallback(
    (
      event:
        | { kind: 'customer-registered'; user: AdminUser }
        | { kind: 'review-needed'; entry: ReviewQueueEntry }
        | { kind: 'approval-success'; customerId: string; manual: boolean }
        | { kind: 'approval-failed'; customerId: string; reason: string }
        | { kind: 'check-failed'; reason: string },
    ) => {
      switch (event.kind) {
        case 'customer-registered': {
          notifyAndShare({
            category: 'customer-new',
            dedupKey: event.user.id,
            titleKey: 'notify.customerRegistered.title',
            bodyKey: 'notify.customerRegistered.body',
            route: '/users',
            severity: 'info',
          });
          platformAudio.playAlert('registration');
          toastRef.current(tRef.current('notify.customerRegistered.title'), 'info');
          break;
        }
        case 'review-needed': {
          notifyAndShare({
            category: 'customer-review',
            dedupKey: event.entry.id,
            titleKey: 'notify.customerReview.title',
            bodyKey: 'notify.customerReview.body',
            route: '/settings',
            severity: 'warning',
          });
          break;
        }
        case 'approval-success': {
          notifyAndShare({
            category: 'customer-approved',
            dedupKey: event.customerId,
            titleKey: 'notify.customerApproved.title',
            bodyKey: 'notify.customerApproved.body',
            route: '/users',
            severity: 'info',
          });
          platformAudio.playAlert('admin');
          toastRef.current(tRef.current('notify.customerApproved.title'), 'success');
          break;
        }
        case 'approval-failed': {
          notifyAndShare({
            category: 'customer-approval-failed',
            dedupKey: event.customerId,
            titleKey: 'notify.customerApprovalFailed.title',
            bodyKey: 'notify.customerApprovalFailed.body',
            route: '/settings',
            severity: 'error',
          });
          platformAudio.playAlert('admin');
          toastRef.current(tRef.current('notify.customerApprovalFailed.title'), 'error');
          break;
        }
        case 'check-failed': {
          // Transient — only surface when it repeats (handled by caller's
          // failure counting in the watcher itself).
          break;
        }
      }
    },
    [notifyAndShare],
  );

  /* --------------------- watcher (module-scope-ish) -------------------- */

  const watcherRefs = useRef<{
    order: OrderWatcher | null;
    customer: CustomerWatcher | null;
    bus: PlatformBus | null;
    leadership: LeadershipHandle | null;
    reconcileTimer: ReturnType<typeof setInterval> | null;
  }>({ order: null, customer: null, bus: null, leadership: null, reconcileTimer: null });

  const runReconcile = useCallback(async () => {
    if (reconcilingRef.current) return;
    reconcilingRef.current = true;
    try {
      const result = await reconcileActiveOrders({
        store: platformOrderStore,
        fetchPage: (params) => getAllUsersAndOrders(params),
        onEvents: handleOrderEvents,
      });
      const watcher = watcherRefs.current.order;
      if (watcher) setOrderStats({ ...watcher.stats() });
      void result;
    } catch {
      // The store already carries a degraded marker; retry on next tick.
    } finally {
      reconcilingRef.current = false;
    }
  }, [handleOrderEvents]);

  /* --------------------------- lifecycle ------------------------------ */

  useEffect(() => {
    if (!authenticated || !sessionKey) return undefined;

    const refs = watcherRefs.current;

    // --- shared managers -------------------------------------------------
    platformNotifications.setTranslator((key, params) =>
      tRef.current(key as TranslationKey, params),
    );
    platformNotifications.setNavigator((route) => {
      if (isSafeNotificationRoute(route)) navigateRef.current(route);
    });
    platformNotifications.setBaseTitle(tRef.current('app.documentTitle'));

    const bus = new PlatformBus();
    bus.setFingerprint(fingerprint);
    refs.bus = bus;
    setPlatformBus(bus);

    appCache.setInvalidationListener((prefix) => {
      if (mirrorInvalidationRef.current) return;
      publishPlatformMessage({ type: 'cache-invalidate', prefix });
    });

    const publishSnapshot = () => {
      const snapshot = platformOrderStore.getSnapshot();
      publishPlatformMessage({
        type: 'orders-snapshot',
        payload: {
          orders: snapshot.orders.slice(0, 500),
          unresolved: [...snapshot.unresolved],
          degraded: snapshot.degraded,
          lastSyncAt: snapshot.lastSyncAt,
        },
      });
    };

    // --- cross-tab subscription (session fingerprint enforced) ----------
    const unsubscribeBus = bus.subscribe((message: PlatformMessage) => {
      if (!fingerprintRef.current) return;
      const messageFp = (message as { fp?: string }).fp;
      if (messageFp !== fingerprintRef.current) return; // strict isolation
      switch (message.type) {
        case 'orders-delta': {
          platformOrderStore.applyEvents(message.payload as OrderEvent[]);
          break;
        }
        case 'orders-snapshot': {
          platformOrderStore.hydrate(
            message.payload as Parameters<typeof platformOrderStore.hydrate>[0],
          );
          break;
        }
        case 'orders-snapshot-request': {
          if (leaderRef.current) publishSnapshot();
          break;
        }
        case 'notifications': {
          platformNotifications.ingestRemote(message.payload as PlatformNotification);
          break;
        }
        case 'notifications-ack': {
          platformNotifications.applyRemoteAck(message.ids);
          break;
        }
        case 'cache-invalidate': {
          mirrorInvalidationRef.current = true;
          try {
            appCache.invalidate(message.prefix);
          } finally {
            mirrorInvalidationRef.current = false;
          }
          break;
        }
        case 'customer-queue': {
          const payload = message.payload as {
            queue?: ReviewQueueEntry[];
            stats?: CustomerWatcherStats;
          };
          if (payload.queue) setCustomerQueue(payload.queue);
          if (payload.stats) setCustomerStats(payload.stats);
          break;
        }
        default:
          break;
      }
    });

    // --- watcher instances ----------------------------------------------
    const orderWatcher = new OrderWatcher({
      store: platformOrderStore,
      fetchPage: (params) =>
        getPlatformOrders({
          status: params.status as OrderStatus | undefined,
          pageNumber: params.pageNumber,
          pageSize: params.pageSize,
        }),
      onEvents: handleOrderEvents,
      onCycle: (info) => {
        setOrderStats({ ...orderWatcher.stats() });
        if (info.ok) syncErrorNotifiedRef.current = false;
        else if (info.failures === 3 && !syncErrorNotifiedRef.current) {
          syncErrorNotifiedRef.current = true;
          notifyAndShare({
            category: 'sync-error',
            dedupKey: `order-sync-${Date.now()}`,
            titleKey: 'notify.syncError.title',
            bodyKey: 'notify.syncError.body',
            route: '/orders',
            severity: 'error',
          });
          platformAudio.playAlert('admin');
          toastRef.current(tRef.current('notify.syncError.title'), 'error');
        }
      },
    });
    refs.order = orderWatcher;

    const customerWatcher = new CustomerWatcher({
      fetchUsers: async () => {
        const response = await apiRequest<unknown>('/api/Account/GetAllUsers');
        let data: unknown = response;
        let serverTimeMs: number | null = null;
        if (isApiEnvelope(response)) {
          data = response.data;
          serverTimeMs = parseServerTimestamp(response.timestamp);
        }
        const rows = Array.isArray(data)
          ? data
          : ((data as { items?: unknown })?.items ?? []);
        const users: AdminUser[] = [];
        for (const row of Array.isArray(rows) ? rows : []) {
          const record = row && typeof row === 'object' ? (row as Record<string, unknown>) : null;
          const parsed = record ? parseAdminUser(record) : null;
          if (parsed) users.push(parsed);
        }
        return { users, serverTimeMs };
      },
      getUser: async (id) => {
        try {
          return await getUserByIdAdmin(id);
        } catch {
          return null;
        }
      },
      confirmPhone: (id) => confirmUserPhoneNumber(id),
      onEvent: handleCustomerEvent,
      onQueueChange: (queue) => {
        setCustomerQueue(queue);
        publishPlatformMessage({
          type: 'customer-queue',
          payload: { queue, stats: customerWatcher.getStats() },
        });
      },
      onStatsChange: (stats) => setCustomerStats(stats),
    });
    refs.customer = customerWatcher;
    setApprovalSettings(customerWatcher.getSettings());
    setApprovalAudit(customerWatcher.getAudit());

    // --- leadership (one order/customer watcher + one sound tab) ---------
    let reconcileInterval: ReturnType<typeof setInterval> | null = null;

    const startLeaderDuties = () => {
      leaderRef.current = true;
      setIsLeader(true);
      setLeaderMode(refs.leadership?.mode ?? 'local');
      platformAudio.setSoundLeader(true);
      orderWatcher.start();
      customerWatcher.start();
      publishSnapshot();
      if (reconcileInterval === null) {
        reconcileInterval = setInterval(() => void runReconcile(), RECONCILE_INTERVAL_MS);
        refs.reconcileTimer = reconcileInterval;
      }
      void runReconcile();
    };

    const stopLeaderDuties = () => {
      leaderRef.current = false;
      setIsLeader(false);
      platformAudio.setSoundLeader(false);
      orderWatcher.stop();
      customerWatcher.stop();
      if (reconcileInterval !== null) {
        clearInterval(reconcileInterval);
        reconcileInterval = null;
        refs.reconcileTimer = null;
      }
      setOrderStats({ ...orderWatcher.stats() });
      setCustomerStats(customerWatcher.getStats());
    };

    const leadership = acquireLeadership({
      bus,
      fingerprint: fingerprint ?? undefined,
      onAcquired: startLeaderDuties,
      onLost: stopLeaderDuties,
    });
    refs.leadership = leadership;
    setLeaderMode(leadership.mode);
    if (leadership.isLeader()) startLeaderDuties();
    else {
      // Follower: ask the leader for the current snapshot.
      publishPlatformMessage({ type: 'orders-snapshot-request' });
    }

    // --- notifications subscription --------------------------------------
    const unsubscribeNotifications = platformNotifications.subscribe((state) =>
      setNotificationState(state),
    );

    // --- audio gesture unlock (real user gestures only) -------------------
    const unlock = () => platformAudio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    // --- network / lifecycle ---------------------------------------------
    const onOnline = () => {
      setOnline(true);
      if (leaderRef.current) {
        void orderWatcher.reconcileNow();
        void customerWatcher.checkNow();
        void runReconcile();
      }
    };
    const onOffline = () => setOnline(false);
    const onVisibility = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
      if (!leaderRef.current) {
        publishPlatformMessage({ type: 'orders-snapshot-request' });
        return;
      }
      void orderWatcher.reconcileIfStale(FOCUS_MIN_AGE_MS);
      void customerWatcher.checkNow();
      if (platformOrderStore.getSnapshot().lastSyncAt === null ||
          Date.now() - (platformOrderStore.getSnapshot().lastSyncAt ?? 0) > RECONCILE_INTERVAL_MS) {
        void runReconcile();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && leaderRef.current) {
        void orderWatcher.reconcileNow();
        void runReconcile();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);

    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);

    return () => {
      unsubscribeBus();
      unsubscribeNotifications();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);

      stopLeaderDuties();
      leadership.release();
      if (reconcileInterval !== null) clearInterval(reconcileInterval);
      refs.order = null;
      refs.customer = null;
      refs.bus = null;
      refs.leadership = null;
      refs.reconcileTimer = null;

      bus.close();
      setPlatformBus(null);
      appCache.setInvalidationListener(null);

      // Safe logout / account-switch cleanup: no stale response can
      // repopulate the cache (epoch bump), shared state is dropped and
      // notifications are cleared for strict session isolation.
      appCache.beginSession();
      platformOrderStore.reset();
      platformNotifications.clear();
      platformNotifications.setNavigator(null);
      platformNotifications.setTranslator(null);
      platformAudio.stopRinging();
      syncErrorNotifiedRef.current = false;
      leaderRef.current = false;
      setIsLeader(false);
      setLeaderMode('none');
      setCustomerQueue([]);
    };
  }, [
    authenticated,
    sessionKey,
    fingerprint,
    handleOrderEvents,
    handleCustomerEvent,
    notifyAndShare,
    runReconcile,
  ]);

  // Keep the tab-title base in sync with locale changes.
  useEffect(() => {
    if (authenticated) platformNotifications.setBaseTitle(t('app.documentTitle'));
  }, [authenticated, t]);

  /* --------------------------- actions -------------------------------- */

  const updateApprovalSettings = useCallback(
    (patch: Partial<CustomerAutomationSettings>) => {
      const watcher = watcherRefs.current.customer;
      if (!watcher) return;
      const next = watcher.updateSettings(patch);
      setApprovalSettings(next);
    },
    [],
  );

  const approveCustomer = useCallback(async (customerId: string) => {
    const watcher = watcherRefs.current.customer;
    if (!watcher) return { ok: false, reason: 'not-running' };
    // Never let a rejected approval (e.g. a failed Web Lock) bubble into
    // the page's click handler as an unhandled rejection — the settings
    // page maps every result to a toast and expects this to resolve.
    let result: { ok: boolean; reason: string };
    try {
      result = await watcher.approveManually(customerId);
    } catch {
      return { ok: false, reason: 'failed' };
    }
    // Refresh the shared users cache and broadcast the new queue/stats.
    appCache.invalidate('admin.users');
    publishPlatformMessage({
      type: 'customer-queue',
      payload: { queue: watcher.getQueue(), stats: watcher.getStats() },
    });
    setCustomerQueue(watcher.getQueue());
    setCustomerStats(watcher.getStats());
    setApprovalAudit(watcher.getAudit());
    return result;
  }, []);

  const checkCustomersNow = useCallback(() => {
    void watcherRefs.current.customer?.checkNow();
  }, []);

  const reconcileOrdersNow = useCallback(() => {
    const watcher = watcherRefs.current.order;
    if (watcher) void watcher.reconcileNow();
    void runReconcile();
  }, [runReconcile]);

  const markNotificationRead = useCallback((id: string) => {
    platformNotifications.markRead(id);
    publishPlatformMessage({ type: 'notifications-ack', ids: [id] });
    // Acknowledging order alerts stops the repeating alarm.
    platformAudio.stopRinging();
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    platformNotifications.markAllRead();
    publishPlatformMessage({ type: 'notifications-ack', ids: 'all' });
    platformAudio.stopRinging();
  }, []);

  const openNotification = useCallback((id: string) => {
    platformNotifications.openNotification(id);
    publishPlatformMessage({ type: 'notifications-ack', ids: [id] });
    platformAudio.stopRinging();
  }, []);

  const requestNativePermission = useCallback(async () => {
    const permission = await platformNotifications.requestNativePermission();
    platformNotifications.setNativeEnabled(permission === 'granted');
    return permission;
  }, []);

  const value = useMemo<PlatformRuntimeValue>(
    () => ({
      online,
      isLeader,
      leaderMode,
      orderStats,
      customerStats,
      customerQueue,
      approvalAudit,
      approvalSettings,
      updateApprovalSettings,
      approveCustomer,
      checkCustomersNow,
      reconcileOrdersNow,
      notifications: notificationState,
      markNotificationRead,
      markAllNotificationsRead,
      openNotification,
      requestNativePermission,
    }),
    [
      online,
      isLeader,
      leaderMode,
      orderStats,
      customerStats,
      customerQueue,
      approvalAudit,
      approvalSettings,
      updateApprovalSettings,
      approveCustomer,
      checkCustomersNow,
      reconcileOrdersNow,
      notificationState,
      markNotificationRead,
      markAllNotificationsRead,
      openNotification,
      requestNativePermission,
    ],
  );

  return (
    <PlatformRuntimeContext.Provider value={value}>{children}</PlatformRuntimeContext.Provider>
  );
}

/** Reuses the admin API fetcher shape for the reconciler. */
function getAllUsersAndOrders(params: {
  pageNumber: number;
  pageSize: number;
  status?: OrderStatus;
}): Promise<{ items: import('../admin/domain/admin').PlatformOrder[]; total: number | null }> {
  return getPlatformOrders({
    status: params.status,
    pageNumber: params.pageNumber,
    pageSize: params.pageSize,
  });
}
