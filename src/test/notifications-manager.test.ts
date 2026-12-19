import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isSafeNotificationRoute,
  NOTIFICATION_ROUTES,
  PlatformNotificationsManager,
  type PlatformNotification,
} from '../features/platform/notificationsManager';

/**
 * Global notification manager: dedup, burst grouping, unread counters,
 * read/mark-all, tab title counter, cross-tab ingest dedup, safe-route
 * navigation, native notification permission + tag dedup + no-PII body.
 */

function makeManager() {
  return new PlatformNotificationsManager();
}

const orderEvent = (dedupKey: string, overrides: Partial<Parameters<PlatformNotificationsManager['notify']>[0]> = {}) => ({
  category: 'order-new' as const,
  dedupKey,
  titleKey: 'notifications.orderNew.title',
  bodyKey: 'notifications.orderNew.body',
  route: '/orders',
  severity: 'info' as const,
  ...overrides,
});

describe('notification dedup & grouping', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never duplicates the same occurrence (poll re-runs, replays)', () => {
    const manager = makeManager();
    const first = manager.notify(orderEvent('order-123'));
    const second = manager.notify(orderEvent('order-123'));
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(manager.getState().entries).toHaveLength(1);
    expect(manager.getState().unread).toBe(1);
  });

  it('scopes dedup per category (new ≠ cancelled for the same order)', () => {
    const manager = makeManager();
    manager.notify(orderEvent('order-123'));
    manager.notify(orderEvent('order-123', { category: 'order-cancelled' }));
    expect(manager.getState().entries).toHaveLength(2);
  });

  it('groups bursts into a single entry with a count', () => {
    const manager = makeManager();
    manager.notify(orderEvent('order-1'));
    vi.advanceTimersByTime(2_000);
    manager.notify(orderEvent('order-2'));
    vi.advanceTimersByTime(2_000);
    manager.notify(orderEvent('order-3'));
    const state = manager.getState();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].count).toBe(3);
    expect(state.unread).toBe(1); // grouped unread still counts once
    expect(state.entries[0].seenKeys).toEqual(['order-1', 'order-2', 'order-3']);
  });

  it('starts a new entry after the 10s burst window', () => {
    const manager = makeManager();
    manager.notify(orderEvent('order-1'));
    vi.advanceTimersByTime(10_001);
    manager.notify(orderEvent('order-2'));
    expect(manager.getState().entries).toHaveLength(2);
  });

  it('does not group into an already-read entry', () => {
    const manager = makeManager();
    const entry = manager.notify(orderEvent('order-1'))!;
    manager.markRead(entry.id);
    manager.notify(orderEvent('order-2'));
    expect(manager.getState().entries).toHaveLength(2);
  });
});

describe('unread counters, read state, title counter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00Z'));
    vi.stubGlobal('document', { title: 'Luqma Admin', visibilityState: 'visible' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('markRead and markAllRead maintain the unread count', () => {
    const manager = makeManager();
    const a = manager.notify(orderEvent('order-1'))!;
    vi.advanceTimersByTime(11_000);
    manager.notify(orderEvent('order-2'));
    expect(manager.getState().unread).toBe(2);

    manager.markRead(a.id);
    expect(manager.getState().unread).toBe(1);

    manager.markAllRead();
    expect(manager.getState().unread).toBe(0);
    expect(manager.getState().entries.every((entry) => entry.read)).toBe(true);
  });

  it('reflects the unread counter in the tab title and clears it', () => {
    const manager = makeManager();
    manager.setBaseTitle('Luqma Admin');
    manager.setTitleCounterEnabled(true);
    expect((document as { title: string }).title).toBe('Luqma Admin');

    manager.notify(orderEvent('order-1'));
    expect((document as { title: string }).title).toBe('(1) Luqma Admin');

    vi.advanceTimersByTime(11_000);
    manager.notify(orderEvent('order-2'));
    expect((document as { title: string }).title).toBe('(2) Luqma Admin');

    manager.markAllRead();
    expect((document as { title: string }).title).toBe('Luqma Admin');
  });

  it('keeps the base title when the counter is disabled', () => {
    const manager = makeManager();
    manager.setBaseTitle('Luqma Admin');
    manager.setTitleCounterEnabled(false);
    manager.notify(orderEvent('order-1'));
    expect((document as { title: string }).title).toBe('Luqma Admin');
  });

  it('caps history at 100 entries', () => {
    const manager = makeManager();
    for (let i = 0; i < 110; i += 1) {
      vi.advanceTimersByTime(11_000); // outside the burst window
      manager.notify(orderEvent(`order-${i}`));
    }
    expect(manager.getState().entries.length).toBeLessThanOrEqual(100);
  });
});

describe('cross-tab ingest', () => {
  it('dedups by id and never resurrects a read entry', () => {
    const manager = makeManager();
    const local = manager.notify(orderEvent('order-1'))!;
    manager.markRead(local.id);

    const remote: PlatformNotification = { ...local, read: false, count: 1 };
    manager.ingestRemote(remote);
    expect(manager.getState().entries[0].read).toBe(true); // still read
    expect(manager.getState().unread).toBe(0);
  });

  it('grows the group count when the remote entry is ahead', () => {
    const manager = makeManager();
    const local = manager.notify(orderEvent('order-1'))!;
    manager.ingestRemote({ ...local, count: 5, seenKeys: ['order-1', 'a', 'b', 'c', 'd'] });
    expect(manager.getState().entries[0].count).toBe(5);
    // Older/equal remote counts are ignored.
    manager.ingestRemote({ ...local, count: 2 });
    expect(manager.getState().entries[0].count).toBe(5);
  });

  it('adopts remote-only entries (leader tab broadcast)', () => {
    const manager = makeManager();
    const remote: PlatformNotification = {
      id: 'order-new:order-9',
      category: 'order-new',
      titleKey: 'k',
      bodyKey: 'b',
      severity: 'info',
      createdAt: Date.now(),
      read: false,
      count: 1,
      seenKeys: ['order-9'],
    };
    manager.ingestRemote(remote);
    manager.ingestRemote(remote); // replayed → deduped
    expect(manager.getState().entries).toHaveLength(1);
    expect(manager.getState().unread).toBe(1);
  });
});

describe('safe navigation', () => {
  it('accepts only the internal route whitelist', () => {
    expect(isSafeNotificationRoute('/orders')).toBe(true);
    expect(isSafeNotificationRoute('/')).toBe(true);
    expect(isSafeNotificationRoute('/settings')).toBe(true);

    expect(isSafeNotificationRoute('javascript:alert(1)')).toBe(false);
    expect(isSafeNotificationRoute('//evil.example')).toBe(false);
    expect(isSafeNotificationRoute('/orders/../../secrets')).toBe(false);
    expect(isSafeNotificationRoute('/unknown')).toBe(false);
    expect(isSafeNotificationRoute('orders')).toBe(false);
    expect(isSafeNotificationRoute(null)).toBe(false);
    expect(isSafeNotificationRoute(42)).toBe(false);
    // Every whitelisted route passes.
    for (const route of NOTIFICATION_ROUTES) expect(isSafeNotificationRoute(route)).toBe(true);
  });

  it('opens only safe routes and still marks the entry read', () => {
    const manager = makeManager();
    const safe = manager.notify(orderEvent('order-1', { route: '/orders' }))!;
    const unsafe = manager.notify(
      orderEvent('order-2', { category: 'sync-error', route: 'javascript:alert(1)' }),
    )!;
    const navigatorFn = vi.fn();
    manager.setNavigator(navigatorFn);

    manager.openNotification(safe.id);
    expect(navigatorFn).toHaveBeenCalledWith('/orders');

    manager.openNotification(unsafe.id);
    expect(navigatorFn).toHaveBeenCalledTimes(1); // unsafe route never navigates
    expect(manager.getState().entries.find((entry) => entry.id === unsafe.id)?.read).toBe(true);
  });

  it('marks read even without a navigator configured', () => {
    const manager = makeManager();
    const entry = manager.notify(orderEvent('order-1'))!;
    manager.openNotification(entry.id);
    expect(manager.getState().entries[0].read).toBe(true);
  });
});

describe('native Web Notifications', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubNotification(permission: NotificationPermission, requestResult: NotificationPermission = 'denied') {
    const instances: Array<{ title: string; options: NotificationOptions; close: () => void }> = [];
    class FakeNotification {
      static permission = permission;
      static requestPermission = vi.fn(async () => requestResult);
      onclick: (() => void) | null = null;
      constructor(
        public title: string,
        public options: NotificationOptions,
      ) {
        instances.push({ title, options, close: () => undefined });
      }
      close() {}
    }
    vi.stubGlobal('Notification', FakeNotification);
    return { instances, requestPermission: FakeNotification.requestPermission };
  }

  it('reports unsupported when the API is missing', async () => {
    vi.stubGlobal('Notification', undefined);
    const manager = makeManager();
    await expect(manager.requestNativePermission()).resolves.toBe('unsupported');
    expect(manager.isNativeEnabled()).toBe(false);
  });

  it('requests permission only via the API and enables on grant', async () => {
    const { requestPermission } = stubNotification('default', 'granted');
    const manager = makeManager();
    const result = await manager.requestNativePermission();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(result).toBe('granted');
    expect(manager.isNativeEnabled()).toBe(true);
  });

  it('does not re-request when already granted', async () => {
    const { requestPermission } = stubNotification('granted');
    const manager = makeManager();
    await expect(manager.requestNativePermission()).resolves.toBe('granted');
    expect(requestPermission).not.toHaveBeenCalled();
    expect(manager.isNativeEnabled()).toBe(true);
  });

  it('stays disabled when permission is denied', async () => {
    stubNotification('denied');
    const manager = makeManager();
    await expect(manager.requestNativePermission()).resolves.toBe('denied');
    expect(manager.isNativeEnabled()).toBe(false);
  });

  it('shows native notifications only while hidden, with tag dedup, no PII', async () => {
    const { instances } = stubNotification('granted');
    vi.stubGlobal('document', { title: 'x', visibilityState: 'hidden' });
    vi.useFakeTimers();
    const manager = makeManager();
    manager.setNativeEnabled(true);
    manager.setTranslator((key, params) => (key === 'groupBody' ? `${params?.count} new` : key));

    manager.notify(orderEvent('order-1'));
    expect(instances).toHaveLength(1);
    expect(instances[0].options.tag).toBe('order-new:order-1'); // OS-level dedup
    // Body comes from the translation key / group counter — never raw PII.
    expect(instances[0].title).toBe('notifications.orderNew.title');

    // Grouping a second event must not re-alert the same OS notification.
    vi.advanceTimersByTime(2_000);
    manager.notify(orderEvent('order-2'));
    expect(instances).toHaveLength(1);

    // A visible tab never spams native notifications.
    vi.stubGlobal('document', { title: 'x', visibilityState: 'visible' });
    vi.advanceTimersByTime(11_000);
    manager.notify(orderEvent('order-3'));
    expect(instances).toHaveLength(1);

    manager.clear();
    vi.useRealTimers();
  });

  it('does not show native notifications without permission', async () => {
    const { instances } = stubNotification('default'); // not granted yet
    vi.stubGlobal('document', { title: 'x', visibilityState: 'hidden' });
    const manager = makeManager();
    manager.setNativeEnabled(true); // optimistic UI flag alone is not enough
    manager.notify(orderEvent('order-1'));
    expect(instances).toHaveLength(0);
  });
});
