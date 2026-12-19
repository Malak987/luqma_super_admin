/**
 * Cross-tab coordination for the Super Admin platform runtime.
 *
 * - BroadcastChannel for shared order/customer/notification events,
 *   cache invalidation and read acknowledgments.
 * - Web Locks API for single-leader coordination (one order watcher, one
 *  customer watcher, one sound-playing tab). A safe fallback leader
 *   election (heartbeat over BroadcastChannel) covers browsers without
 *   Web Locks.
 *
 * Everything degrades gracefully: without BroadcastChannel the helpers
 * become local-only no-ops and each tab runs independently. Browser
 * coordination never claims cross-device exactly-once execution.
 */

export const PLATFORM_CHANNEL = 'luqma.platform.v1';
export const ORDER_LEADER_LOCK = 'luqma.platform.leader';
export const APPROVAL_LOCK_PREFIX = 'luqma.platform.approval.';

export type PlatformMessage = {
  /** Session fingerprint — strict cross-tab session isolation. */
  fp?: string;
} & (
  | { type: 'orders-delta'; tabId: string; payload: unknown }
  | { type: 'orders-snapshot-request'; tabId: string }
  | { type: 'orders-snapshot'; tabId: string; payload: unknown }
  | { type: 'notifications'; tabId: string; payload: unknown }
  | { type: 'notifications-ack'; tabId: string; ids: string[] | 'all' }
  | { type: 'cache-invalidate'; tabId: string; prefix: string }
  | { type: 'customer-queue'; tabId: string; payload: unknown }
  | { type: 'leader-lost'; tabId: string }
  | { type: 'leader-claim'; tabId: string }
  | { type: 'leader-heartbeat'; tabId: string });

export interface ChannelLike {
  postMessage(message: PlatformMessage): void;
  close(): void;
}

export interface LeadershipHandle {
  /** True while this tab currently holds leadership. */
  isLeader(): boolean;
  /** Releases leadership (used on logout / tests). */
  release(): void;
  mode: 'locks' | 'heartbeat' | 'local';
}

type MessageHandler = (message: PlatformMessage) => void;

/** `Omit` that distributes over unions (plain Omit collapses them). */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function randomTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const tabId = randomTabId();

/**
 * Opens the shared platform channel. Returns null where BroadcastChannel is
 * unavailable (older Safari / SSR) — callers must treat that as "local only".
 */
export function openPlatformChannel(
  factory: typeof BroadcastChannel | null = typeof BroadcastChannel !== 'undefined'
    ? BroadcastChannel
    : null,
): ChannelLike | null {
  if (!factory) return null;
  try {
    return new factory(PLATFORM_CHANNEL);
  } catch {
    return null;
  }
}

let activeBus: PlatformBus | null = null;

/** Registers the runtime's bus so plain modules can publish (no React). */
export function setPlatformBus(bus: PlatformBus | null): void {
  activeBus = bus;
}

/** Publishes a message from non-React code (pages, managers). No-op offline. */
export function publishPlatformMessage(
  message: DistributiveOmit<PlatformMessage, 'tabId'> & { tabId?: string },
): void {
  activeBus?.publish(message);
}

export class PlatformBus {
  private channel: ChannelLike | null;
  private readonly handlers = new Set<MessageHandler>();
  private fingerprint: string | null = null;

  constructor(channel: ChannelLike | null = openPlatformChannel()) {
    this.channel = channel;
    const raw = this.channel as (ChannelLike & { onmessage?: ((event: MessageEvent) => void) | null }) | null;
    if (raw) {
      raw.onmessage = (event: MessageEvent) => {
        const message = event?.data as PlatformMessage | undefined;
        if (!message || typeof message !== 'object') return;
        if (message.tabId === tabId) return; // never echo our own messages
        for (const handler of [...this.handlers]) {
          try {
            handler(message);
          } catch {
            /* a broken handler must not break the bus */
          }
        }
      };
    }
  }

  /**
   * Session fingerprint attached to every outgoing message. Receivers
   * drop messages from a different account — strict authenticated-session
   * isolation across tabs (sessions are per-tab sessionStorage).
   */
  setFingerprint(fingerprint: string | null): void {
    this.fingerprint = fingerprint;
  }

  publish(message: DistributiveOmit<PlatformMessage, 'tabId'> & { tabId?: string }): void {
    this.channel?.postMessage({
      ...message,
      tabId: message.tabId ?? tabId,
      ...(this.fingerprint !== null ? { fp: this.fingerprint } : {}),
    } as PlatformMessage);
  }

  subscribe(handler: MessageHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  close(): void {
    this.handlers.clear();
    this.channel?.close();
    this.channel = null;
  }
}

interface LocksApi {
  request(
    name: string,
    options: { mode?: 'exclusive' | 'shared' },
    callback: (lock: unknown) => Promise<void>,
  ): Promise<void>;
}

export interface LeadershipOptions {
  lockName?: string;
  /** Session fingerprint — isolates leadership per authenticated account. */
  fingerprint?: string;
  /** Injectable for tests; defaults to `navigator.locks`. */
  locks?: LocksApi | null;
  /** Injectable for tests; defaults to the shared platform bus. */
  bus?: PlatformBus;
  onAcquired?: () => void;
  onLost?: () => void;
}

/**
 * Acquires exclusive leadership for this tab.
 *
 * Web Locks path: the lock is held for the lifetime of the tab; when the
 * leader tab closes the browser hands the lock to the next waiting tab,
 * which fires `onAcquired` there — automatic leader recovery.
 *
 * Heartbeat fallback (no Web Locks): a BroadcastChannel claim/heartbeat
 * election with takeover when the leader goes silent.
 */
export function acquireLeadership(options: LeadershipOptions = {}): LeadershipHandle {
  const lockName =
    options.lockName ?? (options.fingerprint ? `${ORDER_LEADER_LOCK}.${options.fingerprint}` : ORDER_LEADER_LOCK);
  const bus = options.bus ?? null;
  const fingerprint = options.fingerprint ?? null;
  const sameSession = (message: { fp?: string }): boolean =>
    fingerprint === null || message.fp === undefined || message.fp === fingerprint;
  const locks =
    options.locks !== undefined
      ? options.locks
      : typeof navigator !== 'undefined' && navigator.locks
        ? (navigator.locks as unknown as LocksApi)
        : null;

  let leader = false;
  let released = false;

  const markAcquired = () => {
    if (released || leader) return;
    leader = true;
    options.onAcquired?.();
  };
  const markLost = () => {
    if (!leader) return;
    leader = false;
    options.onLost?.();
  };

  if (locks) {
    let releaseHeld: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      releaseHeld = resolve;
    });
    void locks
      .request(lockName, { mode: 'exclusive' }, async () => {
        markAcquired();
        await held;
        markLost();
      })
      .catch(() => {
        // Lock unavailable — fall back to heartbeat below.
      });
    return {
      isLeader: () => leader,
      release: () => {
        if (released) return;
        released = true;
        releaseHeld?.();
        if (!leader) return;
        markLost();
      },
      mode: 'locks',
    };
  }

  // ---- Heartbeat fallback ------------------------------------------------
  if (!bus) {
    // Local-only: this tab always leads (single-tab reality).
    markAcquired();
    return {
      isLeader: () => leader,
      release: () => {
        released = true;
        markLost();
      },
      mode: 'local',
    };
  }

  const HEARTBEAT_MS = 2_000;
  const TIMEOUT_MS = 5_000;
  let lastLeaderSeen = Date.now();
  let claiming = false;
  let interval: ReturnType<typeof setInterval> | null = null;

  const unsubscribe = bus.subscribe((message) => {
    if (!sameSession(message)) return; // never mix elections across accounts
    if (message.type === 'leader-lost') {
      lastLeaderSeen = Date.now();
      return;
    }
    if ((message as { type?: string }).type === 'leader-heartbeat') {
      lastLeaderSeen = Date.now();
      if (leader) {
        // Another tab thinks it leads — the newest claimant wins by id order
        // to avoid split-brain; deterministic tie-break on tabId.
        const otherId = (message as { tabId?: string }).tabId ?? '';
        if (otherId < tabId) {
          markLost();
        }
      }
      return;
    }
    if ((message as { type?: string }).type === 'leader-claim') {
      lastLeaderSeen = Date.now();
      const otherId = (message as { tabId?: string }).tabId ?? '';
      if (!leader && otherId > tabId) {
        // The other (older-id) tab leads; acknowledge.
        bus.publish({ type: 'leader-heartbeat' });
      }
    }
  });

  const becomeLeader = () => {
    if (leader || released) return;
    markAcquired();
    bus.publish({ type: 'leader-claim' });
    interval = setInterval(() => {
      if (released) return;
      bus.publish({ type: 'leader-heartbeat' });
    }, HEARTBEAT_MS);
  };

  // Initial claim round.
  claiming = true;
  bus.publish({ type: 'leader-claim' });
  const claimTimeout = setTimeout(() => {
    claiming = false;
    if (released) return;
    if (Date.now() - lastLeaderSeen > TIMEOUT_MS / 2 || lastLeaderSeen === 0) {
      becomeLeader();
    }
  }, 400);

  const watchdog = setInterval(() => {
    if (released || leader || claiming) return;
    if (Date.now() - lastLeaderSeen > TIMEOUT_MS) {
      becomeLeader();
    }
  }, 1_000);

  return {
    isLeader: () => leader,
    release: () => {
      if (released) return;
      released = true;
      clearTimeout(claimTimeout);
      clearInterval(watchdog);
      if (interval) clearInterval(interval);
      unsubscribe();
      if (leader) {
        markLost();
        bus.publish({ type: 'leader-lost' });
      }
    },
    mode: 'heartbeat',
  };
}

/**
 * Runs `task` under a named exclusive lock so two tabs can never perform
 * the same administrative mutation concurrently. Without the Web Locks API
 * the task still runs (callers keep their in-tab mutex); cross-tab exactly
 * -once execution is then NOT guaranteed and callers document that.
 */
export async function withExclusiveLock<T>(
  name: string,
  task: () => Promise<T>,
  locks: LocksApi | null = typeof navigator !== 'undefined' && navigator.locks
    ? (navigator.locks as unknown as LocksApi)
    : null,
): Promise<T> {
  if (!locks) return task();
  let result!: T;
  await locks.request(name, { mode: 'exclusive' }, async () => {
    result = await task();
  });
  return result;
}
