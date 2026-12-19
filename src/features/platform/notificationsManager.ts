/**
 * Centralized platform notification manager (frontend-only).
 *
 * One global manager owns the notification history, unread counters,
 * acknowledgments, burst grouping, cross-tab deduplication, browser-tab
 * title counters and native Web Notification display for the whole Super
 * Admin console. It is framework-agnostic (React subscribes to it) so its
 * behavior is unit-testable without a DOM test harness.
 *
 * Privacy: native OS notifications carry only the minimum actionable text
 * (never phone numbers, addresses or other sensitive personal data).
 */

export type NotificationCategory =
  | 'order-new'
  | 'order-cancelled'
  | 'order-status'
  | 'customer-new'
  | 'customer-approved'
  | 'customer-approval-failed'
  | 'customer-review'
  | 'store-new'
  | 'sync-error';

export type NotificationSeverity = 'info' | 'warning' | 'error';

export interface PlatformNotification {
  /** Deterministic — `${category}:${first dedupKey}` (cross-tab stable). */
  id: string;
  category: NotificationCategory;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, string | number>;
  route?: string;
  severity: NotificationSeverity;
  createdAt: number;
  read: boolean;
  /** Burst grouping: how many distinct events this entry represents. */
  count: number;
  /** Dedup keys already folded into this entry (capped). */
  seenKeys: string[];
}

export interface NotifyInput {
  category: NotificationCategory;
  /** Stable per-occurrence key (e.g. order id) — repeats never duplicate. */
  dedupKey: string;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, string | number>;
  route?: string;
  severity?: NotificationSeverity;
}

export interface NotificationsState {
  entries: PlatformNotification[];
  unread: number;
}

type Listener = (state: NotificationsState) => void;

const STORAGE_KEY = 'luqma.platform.notifications.v1';
const MAX_ENTRIES = 100;
const MAX_SEEN_KEYS = 60;
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const BURST_WINDOW_MS = 10_000;

/** Only these internal routes are ever opened from a notification click. */
export const NOTIFICATION_ROUTES: readonly string[] = [
  '/',
  '/orders',
  '/stores',
  '/users',
  '/advertisements',
  '/commission',
  '/catalog',
  '/offers',
  '/settings',
];

export function isSafeNotificationRoute(route: unknown): route is string {
  if (typeof route !== 'string') return false;
  if (!route.startsWith('/') || route.startsWith('//')) return false;
  if (route.includes('..')) return false;
  return NOTIFICATION_ROUTES.includes(route);
}

type Translator = (key: string, params?: Record<string, string | number>) => string;
type NavigatorFn = (route: string) => void;

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function loadEntries(): PlatformNotification[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { entries?: unknown };
    const entries = Array.isArray(parsed.entries) ? (parsed.entries as PlatformNotification[]) : [];
    const cutoff = Date.now() - MAX_AGE_MS;
    return entries
      .filter(
        (entry) =>
          entry &&
          typeof entry.id === 'string' &&
          typeof entry.createdAt === 'number' &&
          entry.createdAt >= cutoff,
      )
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

export class PlatformNotificationsManager {
  private entries: PlatformNotification[];
  private listeners = new Set<Listener>();
  private translator: Translator | null = null;
  private navigatorFn: NavigatorFn | null = null;
  private baseTitle: string | null = null;
  private titleCounterEnabled = true;
  private nativeEnabled = false;
  private shownNativeIds = new Set<string>();
  private stateCache: NotificationsState;

  constructor() {
    this.entries = loadEntries();
    this.stateCache = this.buildState();
    if (typeof document !== 'undefined') {
      this.baseTitle = document.title;
      this.applyTitle();
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getState(): NotificationsState {
    return this.stateCache;
  }

  setTranslator(translator: Translator | null): void {
    this.translator = translator;
  }

  /** Router navigation sink — set by the runtime provider. */
  setNavigator(navigatorFn: NavigatorFn | null): void {
    this.navigatorFn = navigatorFn;
  }

  setBaseTitle(title: string): void {
    this.baseTitle = title;
    this.applyTitle();
  }

  setTitleCounterEnabled(enabled: boolean): void {
    this.titleCounterEnabled = enabled;
    this.applyTitle();
  }

  /** Mirrors the native-permission opt-in (requested only via UI gesture). */
  setNativeEnabled(enabled: boolean): void {
    this.nativeEnabled = enabled;
    if (!enabled) this.shownNativeIds.clear();
  }

  isNativeEnabled(): boolean {
    return this.nativeEnabled;
  }

  /**
   * Creates or groups notifications. Duplicate dedup keys (same event seen
   * again by another poll, reconciliation or tab) are dropped; distinct
   * events of the same category arriving inside the burst window fold into
   * one grouped entry with a counter.
   */
  notify(input: NotifyInput): PlatformNotification | null {
    const now = Date.now();
    // Dedup is scoped per category: the same order id may legitimately
    // produce a "new order" entry and later a "cancelled" entry, but the
    // same occurrence must never notify twice (poll re-runs, reconcile,
    // leader changes, cross-tab replays).
    const recent = this.entries.find(
      (entry) => entry.category === input.category && entry.seenKeys.includes(input.dedupKey),
    );
    if (recent) return null;

    const grouped = this.entries.find(
      (entry) =>
        !entry.read &&
        entry.category === input.category &&
        now - entry.createdAt <= BURST_WINDOW_MS &&
        entry.seenKeys.length < MAX_SEEN_KEYS,
    );
    if (grouped) {
      grouped.seenKeys.push(input.dedupKey);
      grouped.count += 1;
      grouped.createdAt = now;
      grouped.read = false;
      this.commit();
      this.showNative(grouped);
      return grouped;
    }

    const entry: PlatformNotification = {
      id: `${input.category}:${input.dedupKey}`,
      category: input.category,
      titleKey: input.titleKey,
      bodyKey: input.bodyKey,
      params: input.params,
      route: input.route,
      severity: input.severity ?? 'info',
      createdAt: now,
      read: false,
      count: 1,
      seenKeys: [input.dedupKey],
    };
    this.entries = [entry, ...this.entries].slice(0, MAX_ENTRIES);
    this.commit();
    this.showNative(entry);
    return entry;
  }

  /** Batch entry point used by watchers (grouping happens across the batch). */
  notifyMany(inputs: readonly NotifyInput[]): void {
    for (const input of inputs) this.notify(input);
  }

  /** Merges an entry created in another tab (id-based dedup). */
  ingestRemote(entry: PlatformNotification): void {
    if (!entry || typeof entry.id !== 'string') return;
    const index = this.entries.findIndex((existing) => existing.id === entry.id);
    if (index !== -1) {
      const existing = this.entries[index];
      // Never resurrect a locally-read entry; only grow the group count.
      if (entry.count <= existing.count) return;
      this.entries = this.entries.map((row) =>
        row.id === entry.id ? { ...row, count: entry.count } : row,
      );
      this.commit();
      return;
    }
    // A grouped remote entry may cover keys our local single entry has.
    this.entries = [entry, ...this.entries].slice(0, MAX_ENTRIES);
    this.commit();
  }

  markRead(id: string): void {
    let changed = false;
    this.entries = this.entries.map((entry) => {
      if (entry.id !== id || entry.read) return entry;
      changed = true;
      return { ...entry, read: true };
    });
    if (changed) this.commit();
    // Acknowledging the grouped entry also stops the repeating order alarm
    // through the runtime subscriber.
  }

  markAllRead(): void {
    if (this.entries.every((entry) => entry.read)) return;
    this.entries = this.entries.map((entry) => (entry.read ? entry : { ...entry, read: true }));
    this.commit();
  }

  /** Applies a remote acknowledgment without re-broadcasting. */
  applyRemoteAck(ids: string[] | 'all'): void {
    let changed = false;
    this.entries = this.entries.map((entry) => {
      const targeted = ids === 'all' || ids.includes(entry.id);
      if (!targeted || entry.read) return entry;
      changed = true;
      return { ...entry, read: true };
    });
    if (changed) this.commit();
  }

  clear(): void {
    if (this.entries.length === 0) return;
    this.entries = [];
    this.shownNativeIds.clear();
    this.commit();
  }

  /** Notification click → validated internal navigation. */
  openNotification(id: string): void {
    const entry = this.entries.find((row) => row.id === id);
    if (!entry) return;
    this.markRead(id);
    if (!isSafeNotificationRoute(entry.route) || !this.navigatorFn) return;
    const route = entry.route;
    try {
      if (typeof window !== 'undefined' && typeof window.focus === 'function') {
        window.focus();
      }
    } catch {
      /* focus is best-effort */
    }
    // Navigate after focus so the target tab receives the event.
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(() => this.navigatorFn?.(route), 0);
    } else {
      this.navigatorFn(route);
    }
  }

  /** Requests native permission — MUST be called from a user gesture. */
  async requestNativePermission(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof Notification === 'undefined') return 'unsupported';
    try {
      const permission =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      this.nativeEnabled = permission === 'granted';
      this.commit();
      return permission;
    } catch {
      return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    }
  }

  private showNative(entry: PlatformNotification): void {
    if (!this.nativeEnabled) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (this.shownNativeIds.has(entry.id)) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
    this.shownNativeIds.add(entry.id);
    try {
      const title = this.translate(entry.titleKey, entry.params);
      // Minimal body: count + category label — no phone numbers, addresses
      // or other personal data ever reach the OS notification layer.
      const body =
        entry.count > 1
          ? `${this.translate('notifications.groupBody', { count: entry.count })}`
          : this.translate(entry.bodyKey, entry.params);
      const notification = new Notification(title, {
        body,
        tag: entry.id,
        icon: '/favicon.png',
      });
      notification.onclick = () => {
        notification.close();
        this.openNotification(entry.id);
      };
    } catch {
      /* browsers may suppress system notifications */
    }
  }

  private translate(key: string, params?: Record<string, string | number>): string {
    if (!this.translator) return key;
    try {
      return this.translator(key, params);
    } catch {
      return key;
    }
  }

  private applyTitle(): void {
    if (typeof document === 'undefined' || this.baseTitle === null) return;
    const unread = this.stateCache.unread;
    const next =
      this.titleCounterEnabled && unread > 0 ? `(${unread}) ${this.baseTitle}` : this.baseTitle;
    if (document.title !== next) document.title = next;
  }

  private buildState(): NotificationsState {
    let unread = 0;
    for (const entry of this.entries) {
      if (!entry.read) unread += 1;
    }
    return { entries: this.entries, unread };
  }

  private persist(): void {
    const storage = safeStorage();
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify({ entries: this.entries.slice(0, MAX_ENTRIES) }));
    } catch {
      /* private mode — history stays in memory */
    }
  }

  private commit(): void {
    this.stateCache = this.buildState();
    this.persist();
    this.applyTitle();
    for (const listener of [...this.listeners]) {
      try {
        listener(this.stateCache);
      } catch {
        /* a broken subscriber must not break notifications */
      }
    }
  }
}

/** The console-wide notification manager. */
export const platformNotifications = new PlatformNotificationsManager();
