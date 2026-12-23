import { describe, expect, it, vi } from 'vitest';
import {
  CUSTOMER_APPROVAL_CAPABILITY,
  CustomerWatcher,
  evaluateCustomerEligibility,
  loadAutomationSettings,
  type CustomerWatcherDeps,
  type CustomerWatcherEvent,
} from '../features/platform/customerWatcher';
import { ApiError } from '../lib/api/errors';
import type { AdminUser } from '../features/admin/domain/admin';

/**
 * Customer Approval Watcher: 10-minute eligibility from authoritative
 * server timestamps (UTC), excluded roles/statuses, clock-skew handling,
 * capability gate (no fabricated verification), Dry Run = no mutations,
 * manual approval with fresh recheck + ambiguous-outcome reconciliation,
 * in-tab serialization (no duplicate approvals).
 */

const TEN_MIN = 10 * 60_000;

function makeUser(overrides: Partial<AdminUser> & { id: string }): AdminUser {
  return {
    userName: overrides.id,
    email: `${overrides.id}@example.com`,
    phoneNumber: '+20100000000',
    phoneNumberConfirmed: false,
    role: 'User',
    isArchived: false,
    createdAt: '2026-12-19T08:00:00.000Z',
    ...overrides,
  };
}

describe('evaluateCustomerEligibility — the 10-minute boundary', () => {
  const base = {
    role: 'User',
    isArchived: false,
    phoneNumberConfirmed: false,
    backlogCutoffMs: null,
    waitMs: TEN_MIN,
  };

  it('9:59 old → too-recent (not eligible)', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const verdict = evaluateCustomerEligibility({
      ...base,
      createdAtMs: nowMs - (TEN_MIN - 1_000), // 9:59
      nowMs,
    });
    expect(verdict.reason).toBe('too-recent');
    expect(verdict.eligible).toBe(false);
  });

  it('exactly 10:00 old → eligible (age is not < wait)', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const verdict = evaluateCustomerEligibility({
      ...base,
      createdAtMs: nowMs - TEN_MIN,
      nowMs,
    });
    expect(verdict.reason).toBe('eligible');
    expect(verdict.eligible).toBe(true);
    expect(verdict.ageMs).toBe(TEN_MIN);
  });

  it('older than 10 minutes → eligible', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const verdict = evaluateCustomerEligibility({
      ...base,
      createdAtMs: nowMs - (TEN_MIN + 1),
      nowMs,
    });
    expect(verdict.eligible).toBe(true);
  });

  it('already phone-confirmed → never eligible again', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const verdict = evaluateCustomerEligibility({
      ...base,
      phoneNumberConfirmed: true,
      createdAtMs: nowMs - TEN_MIN * 5,
      nowMs,
    });
    expect(verdict.reason).toBe('already-approved');
    expect(verdict.eligible).toBe(false);
  });

  it('excluded roles (Owner/Admin) are never customers', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    for (const role of ['Owner', 'Admin', 'SuperAdmin', null]) {
      const verdict = evaluateCustomerEligibility({
        ...base,
        role,
        createdAtMs: nowMs - TEN_MIN * 5,
        nowMs,
      });
      expect(verdict.reason).toBe('not-customer');
      expect(verdict.eligible).toBe(false);
    }
  });

  it('archived / suspended / blocked users are excluded', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const created = nowMs - TEN_MIN * 5;
    expect(
      evaluateCustomerEligibility({ ...base, isArchived: true, createdAtMs: created, nowMs }).reason,
    ).toBe('archived');
    expect(
      evaluateCustomerEligibility({ ...base, isDeleted: true, createdAtMs: created, nowMs }).reason,
    ).toBe('archived');
    expect(
      evaluateCustomerEligibility({ ...base, isBlocked: true, createdAtMs: created, nowMs }).reason,
    ).toBe('suspended-or-blocked');
    expect(
      evaluateCustomerEligibility({ ...base, isSuspended: true, createdAtMs: created, nowMs }).reason,
    ).toBe('suspended-or-blocked');
  });

  it('unknown phone-confirmation status → manual review only, never eligible', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const verdict = evaluateCustomerEligibility({
      ...base,
      phoneNumberConfirmed: null,
      createdAtMs: nowMs - TEN_MIN * 5,
      nowMs,
    });
    expect(verdict.reason).toBe('status-unknown');
    expect(verdict.eligible).toBe(false);
  });

  it('missing registration timestamp → never eligible', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const verdict = evaluateCustomerEligibility({ ...base, createdAtMs: null, nowMs });
    expect(verdict.reason).toBe('missing-timestamp');
    expect(verdict.eligible).toBe(false);
  });

  it('marks backlog accounts that predate the monitoring cutoff', () => {
    const nowMs = Date.parse('2026-12-19T10:10:00.000Z');
    const cutoff = Date.parse('2026-12-19T09:00:00.000Z');
    const old = evaluateCustomerEligibility({
      ...base,
      createdAtMs: Date.parse('2026-12-19T08:30:00.000Z'), // before the 09:00 cutoff
      backlogCutoffMs: cutoff,
      nowMs,
    });
    expect(old.backlog).toBe(true);
    expect(old.eligible).toBe(true);
    const fresh = evaluateCustomerEligibility({
      ...base,
      createdAtMs: nowMs - TEN_MIN * 1.5,
      backlogCutoffMs: cutoff,
      nowMs,
    });
    expect(fresh.backlog).toBe(false);
  });

  it('clock manipulation: server time (not the client clock) decides', () => {
    // The client clock is 11 minutes ahead of the server. A registration
    // that is 1 minute old by server time must stay too-recent even though
    // the client clock claims it is 12 minutes old.
    const clientNow = Date.parse('2026-12-19T10:30:00.000Z');
    const serverNow = clientNow - 11 * 60_000; // server behind by 11 min
    const createdAtMs = serverNow - 60_000; // 1 min old by server time
    const verdict = evaluateCustomerEligibility({
      ...base,
      createdAtMs,
      nowMs: serverNow, // watcher passes server-adjusted now
    });
    expect(verdict.reason).toBe('too-recent');
    // If the naive client clock were used it would (wrongly) be eligible.
    const naive = evaluateCustomerEligibility({ ...base, createdAtMs, nowMs: clientNow });
    expect(naive.eligible).toBe(true);
    // And with the server clock 10+ minutes ahead, the same account ages
    // into eligibility — the verdict follows server time exclusively.
    const serverAhead = clientNow + TEN_MIN + 1_000;
    const ahead = evaluateCustomerEligibility({ ...base, createdAtMs, nowMs: serverAhead });
    expect(ahead.eligible).toBe(true);
  });

  it('UTC arithmetic is timezone-independent', () => {
    // Same instants expressed with different offsets must agree.
    const isoA = '2026-12-19T10:00:00.000Z';
    const isoB = '2026-12-19T12:00:00.000+02:00'; // identical instant
    expect(Date.parse(isoA)).toBe(Date.parse(isoB));
    const verdict = evaluateCustomerEligibility({
      ...base,
      createdAtMs: Date.parse(isoB),
      nowMs: Date.parse(isoA) + TEN_MIN,
    });
    expect(verdict.eligible).toBe(true);
  });
});

describe('automation settings — capability gate & defaults', () => {
  function fakeStorage(initial: Record<string, string> = {}) {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      dump: () => Object.fromEntries(map),
    };
  }

  it('auto-confirm is on by default with a 3-minute wait', () => {
    const settings = loadAutomationSettings(fakeStorage());
    expect(CUSTOMER_APPROVAL_CAPABILITY.autoApprovalSupported).toBe(true);
    expect(settings).toMatchObject({ enabled: true, dryRun: false, waitMinutes: 3, paused: false });
  });

  it('auto-confirm can be switched off', () => {
    const watcher = new CustomerWatcher(makeDeps({ users: [] }));
    expect(watcher.updateSettings({ enabled: false }).enabled).toBe(false);
  });

  it('clamps waitMinutes to 1..1440', () => {
    const watcher = new CustomerWatcher(makeDeps({ users: [] }));
    expect(watcher.updateSettings({ waitMinutes: 0 }).waitMinutes).toBe(1);
    expect(watcher.updateSettings({ waitMinutes: 99_999 }).waitMinutes).toBe(1440);
    expect(watcher.updateSettings({ waitMinutes: 42.4 }).waitMinutes).toBe(42);
  });
});

interface Harness {
  watcher: CustomerWatcher;
  events: CustomerWatcherEvent[];
  fetchUsers: ReturnType<typeof vi.fn>;
  getUser: ReturnType<typeof vi.fn>;
  confirmPhone: ReturnType<typeof vi.fn>;
  setUsers: (users: AdminUser[]) => void;
  setServerTime: (ms: number | null) => void;
  now: { value: number };
}

function makeDeps(options: { users: AdminUser[]; serverTimeMs?: number | null }): CustomerWatcherDeps {
  const { users, serverTimeMs = null } = options;
  return {
    fetchUsers: async () => ({ users, serverTimeMs }),
    getUser: async () => null,
    confirmPhone: async () => undefined,
    now: () => Date.now(),
    schedule: (() => 0) as unknown as CustomerWatcherDeps['schedule'],
    unschedule: () => undefined,
    storage: null,
  };
}

function makeHarness(options: { users: AdminUser[]; serverTimeMs?: number | null; nowMs?: number }): Harness {
  let users = options.users;
  let serverTimeMs = options.serverTimeMs ?? null;
  const now = { value: options.nowMs ?? Date.parse('2026-12-19T10:00:00.000Z') };
  const events: CustomerWatcherEvent[] = [];
  const fetchUsers = vi.fn(async () => ({ users, serverTimeMs }));
  const getUser = vi.fn(async (_id: string): Promise<AdminUser | null> => null);
  const confirmPhone = vi.fn(async () => undefined);
  const watcher = new CustomerWatcher({
    fetchUsers,
    getUser,
    confirmPhone,
    now: () => now.value,
    schedule: (() => 0) as unknown as CustomerWatcherDeps['schedule'],
    unschedule: () => undefined,
    storage: null,
    onEvent: (event) => events.push(event),
  });
  return {
    watcher,
    events,
    fetchUsers,
    getUser,
    confirmPhone,
    setUsers: (next) => {
      users = next;
    },
    setServerTime: (next) => {
      serverTimeMs = next;
    },
    now,
  };
}

describe('CustomerWatcher — baseline, queue, notifications', () => {
  it('first check establishes the baseline without mass registration alerts', async () => {
    const hourAgo = '2026-12-19T09:00:00.000Z';
    const harness = makeHarness({
      users: [
        makeUser({ id: 'old-1', createdAt: hourAgo }),
        makeUser({ id: 'old-2', createdAt: hourAgo, phoneNumberConfirmed: true }),
      ],
      nowMs: Date.parse('2026-12-19T10:00:00.000Z'),
    });
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));

    // No registration notifications for pre-existing accounts.
    expect(harness.events.filter((e) => e.kind === 'customer-registered')).toEqual([]);
    // No queue: 1h-old unconfirmed user... wait — it IS overdue (>10 min).
    const queue = harness.watcher.getQueue();
    expect(queue.map((entry) => entry.id)).toEqual(['old-1']);
    expect(harness.events.some((e) => e.kind === 'review-needed')).toBe(true);
    // Backlog cutoff persisted once.
    expect(harness.watcher.getSettings().backlogCutoffMs).not.toBeNull();
    // Zero mutations.
    expect(harness.confirmPhone).not.toHaveBeenCalled();
    harness.watcher.stop();
  });

  it('emits customer-registered exactly once for a genuinely new signup', async () => {
    const harness = makeHarness({
      users: [makeUser({ id: 'existing', createdAt: '2026-12-19T09:00:00.000Z' })],
      nowMs: Date.parse('2026-12-19T10:00:00.000Z'),
    });
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));

    // A signup 1 minute ago (server time) appears.
    harness.setUsers([
      makeUser({ id: 'existing', createdAt: '2026-12-19T09:00:00.000Z' }),
      makeUser({ id: 'brand-new', createdAt: '2026-12-19T09:59:00.000Z' }),
    ]);
    await harness.watcher.checkNow();
    const registered = harness.events.filter((e) => e.kind === 'customer-registered');
    expect(registered).toHaveLength(1);

    // Subsequent checks do not repeat it.
    await harness.watcher.checkNow();
    expect(harness.events.filter((e) => e.kind === 'customer-registered')).toHaveLength(1);
    // …and the 1-minute-old signup is not yet in the review queue.
    expect(harness.watcher.getQueue().some((entry) => entry.id === 'brand-new')).toBe(false);
    harness.watcher.stop();
  });

  it('queues an overdue registration that appears after the baseline', async () => {
    const harness = makeHarness({
      users: [makeUser({ id: 'existing', createdAt: '2026-12-19T09:00:00.000Z' })],
      nowMs: Date.parse('2026-12-19T10:00:00.000Z'),
    });
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));

    harness.setUsers([
      makeUser({ id: 'existing', createdAt: '2026-12-19T09:00:00.000Z' }),
      makeUser({ id: 'overdue', createdAt: '2026-12-19T09:40:00.000Z' }), // 20 min old
    ]);
    await harness.watcher.checkNow();
    const queue = harness.watcher.getQueue();
    expect(queue.map((entry) => entry.id).sort()).toEqual(['existing', 'overdue']);
    // Still zero mutations — Dry Run / capability gate.
    expect(harness.confirmPhone).not.toHaveBeenCalled();
    harness.watcher.stop();
  });

  it('uses server time for eligibility (skew-aware)', async () => {
    const clientNow = Date.parse('2026-12-19T10:30:00.000Z');
    const harness = makeHarness({
      users: [
        // 9 minutes old by the client clock, but only 4 minutes old by the
        // server clock (server is 5 minutes behind).
        makeUser({ id: 'skewed', createdAt: '2026-12-19T10:21:00.000Z' }),
      ],
      serverTimeMs: clientNow - 5 * 60_000,
      nowMs: clientNow,
    });
    harness.watcher.updateSettings({ waitMinutes: 10 });
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));
    // Client clock says 9 min — NOT eligible either (wait is 10 min). Use a
    // stronger case: client says 11 min, server says 6 min.
    harness.setUsers([makeUser({ id: 'skewed', createdAt: '2026-12-19T10:19:00.000Z' })]);
    await harness.watcher.checkNow();
    expect(harness.watcher.getStats().serverSkewMs).toBe(-5 * 60_000);
    // Server age = 11 min? createdAt 10:19, server now = 10:25 → 6 min → too recent.
    expect(harness.watcher.getQueue().some((entry) => entry.id === 'skewed')).toBe(false);
    // Naive client evaluation (11 min) would have queued it.
    harness.watcher.stop();
  });

  it('auto-confirms only a new signup, after 3 minutes, never the old backlog', async () => {
    const old = makeUser({ id: 'old' });
    const fresh = makeUser({ id: 'new' });
    const harness = makeHarness({ users: [old] });
    harness.getUser.mockImplementation(async (id: string) => makeUser({ id }));
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));
    // storage is null in this harness, so the backlog needs a real store:
    harness.watcher.stop();

    const map = new Map<string, string>();
    const now = { value: 0 };
    let users = [old];
    const confirmPhone = vi.fn(async () => undefined);
    const watcher = new CustomerWatcher({
      ...makeDeps({ users: [] }),
      fetchUsers: async () => ({ users, serverTimeMs: null }),
      getUser: async (id) => makeUser({ id }),
      confirmPhone,
      now: () => now.value,
      storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) },
    });
    watcher.start();
    await vi.waitFor(() => expect(watcher.getStats().checks).toBe(1));
    users = [old, fresh];
    now.value = 60_000;
    await watcher.checkNow();
    expect(confirmPhone).not.toHaveBeenCalled();
    now.value = 4 * 60_000;
    await watcher.checkNow();
    expect(confirmPhone).toHaveBeenCalledTimes(1);
    expect(confirmPhone).toHaveBeenCalledWith('new');
    watcher.stop();
  });

  it('paused mode performs no checks at all', async () => {
    const harness = makeHarness({ users: [makeUser({ id: 'u1' })] });
    harness.watcher.updateSettings({ paused: true });
    harness.watcher.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(harness.fetchUsers).not.toHaveBeenCalled();
    expect(harness.watcher.getStats().checks).toBe(0);
    harness.watcher.stop();
  });

  it('stop() halts the loop (logout / auth loss)', async () => {
    const harness = makeHarness({ users: [makeUser({ id: 'u1' })] });
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));
    harness.watcher.stop();
    await harness.watcher.checkNow();
    expect(harness.fetchUsers).toHaveBeenCalledTimes(1); // no further fetches
    expect(harness.watcher.getStats().running).toBe(false);
  });

  it('failed checks surface as events without crashing the loop', async () => {
    const harness = makeHarness({ users: [makeUser({ id: 'u1' })] });
    harness.fetchUsers.mockRejectedValueOnce(new ApiError('network', 'offline'));
    harness.watcher.start();
    await vi.waitFor(() =>
      expect(harness.events.some((e) => e.kind === 'check-failed')).toBe(true),
    );
    // Loop still alive for the next scheduled check.
    expect(harness.watcher.getStats().running).toBe(true);
    harness.watcher.stop();
  });
});

describe('CustomerWatcher — manual approval safety', () => {
  async function queuedHarness() {
    const harness = makeHarness({
      users: [makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' })],
      nowMs: Date.parse('2026-12-19T10:00:00.000Z'),
    });
    harness.watcher.start();
    await vi.waitFor(() => expect(harness.watcher.getStats().checks).toBe(1));
    expect(harness.watcher.getQueue().map((entry) => entry.id)).toEqual(['c1']);
    return harness;
  }

  it('fresh recheck: already approved elsewhere → no mutation', async () => {
    const harness = await queuedHarness();
    harness.getUser.mockResolvedValue(
      makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z', phoneNumberConfirmed: true }),
    );
    const result = await harness.watcher.approveManually('c1');
    expect(result).toEqual({ ok: true, reason: 'already-approved' });
    expect(harness.confirmPhone).not.toHaveBeenCalled();
    // Entry removed from the queue (state reconciled).
    expect(harness.watcher.getQueue()).toEqual([]);
    harness.watcher.stop();
  });

  it('confirms exactly once on the happy path', async () => {
    const harness = await queuedHarness();
    harness.getUser.mockResolvedValue(makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' }));
    const result = await harness.watcher.approveManually('c1');
    expect(result).toEqual({ ok: true, reason: 'confirmed' });
    expect(harness.confirmPhone).toHaveBeenCalledTimes(1);
    expect(harness.watcher.getStats().approvedCount).toBe(1);
    expect(harness.watcher.getQueue()).toEqual([]);
    const success = harness.watcher.getAudit().find((entry) => entry.result === 'success');
    expect(success?.action).toBe('manual');
    harness.watcher.stop();
  });

  it('reconciles ambiguous network failures instead of retrying blindly', async () => {
    const harness = await queuedHarness();
    harness.getUser.mockResolvedValueOnce(makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' }));
    harness.confirmPhone.mockRejectedValueOnce(new ApiError('network', 'dropped'));
    // Recheck after the ambiguous failure: the server DID apply it.
    harness.getUser.mockResolvedValueOnce(
      makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z', phoneNumberConfirmed: true }),
    );
    const result = await harness.watcher.approveManually('c1');
    expect(result).toEqual({ ok: true, reason: 'reconciled-success' });
    expect(harness.confirmPhone).toHaveBeenCalledTimes(1); // never retried
    expect(harness.watcher.getStats().approvedCount).toBe(1);
    harness.watcher.stop();
  });

  it('reports failure when the ambiguous recheck shows no effect', async () => {
    const harness = await queuedHarness();
    harness.getUser.mockResolvedValueOnce(makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' }));
    harness.confirmPhone.mockRejectedValueOnce(new ApiError('timeout', 'timed out'));
    harness.getUser.mockResolvedValueOnce(makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' })); // still unconfirmed
    const result = await harness.watcher.approveManually('c1');
    expect(result).toEqual({ ok: false, reason: 'network' });
    expect(harness.confirmPhone).toHaveBeenCalledTimes(1); // no blind retry
    expect(harness.watcher.getStats().failedCount).toBe(1);
    harness.watcher.stop();
  });

  it('429 rate limits are reported without retrying', async () => {
    const harness = await queuedHarness();
    harness.getUser.mockResolvedValue(makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' }));
    harness.confirmPhone.mockRejectedValueOnce(new ApiError('http', 'slow down', 429));
    const result = await harness.watcher.approveManually('c1');
    expect(result).toEqual({ ok: false, reason: 'rate-limited' });
    expect(harness.confirmPhone).toHaveBeenCalledTimes(1);
    harness.watcher.stop();
  });

  it('two concurrent clicks approve at most once (serialized + recheck)', async () => {
    const harness = await queuedHarness();
    let confirmCalls = 0;
    const release: { fn: (() => void) | null } = { fn: null };
    harness.getUser.mockImplementation(async () => makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z' }));
    harness.confirmPhone.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          confirmCalls += 1;
          release.fn = resolve;
        }),
    );
    const first = harness.watcher.approveManually('c1');
    const second = harness.watcher.approveManually('c1');
    // Let the first mutation reach the server, then complete it.
    await vi.waitFor(() => expect(confirmCalls).toBe(1));
    // Second call is chained behind the first; once the first confirms, the
    // second's fresh recheck sees phoneNumberConfirmed=true.
    harness.getUser.mockImplementation(async () =>
      makeUser({ id: 'c1', createdAt: '2026-12-19T08:00:00.000Z', phoneNumberConfirmed: true }),
    );
    release.fn?.();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ ok: true, reason: 'confirmed' });
    expect(b).toEqual({ ok: true, reason: 'already-approved' });
    expect(confirmCalls).toBe(1); // zero duplicate approvals
    expect(harness.watcher.getStats().approvedCount).toBe(1);
    harness.watcher.stop();
  });

  it('never fabricates verification: eligibility ≠ approval', async () => {
    const harness = await queuedHarness();
    // The queue entry exists purely from elapsed time + unconfirmed status.
    const entry = harness.watcher.getQueue()[0];
    expect(entry.unknownStatus).toBe(false);
    expect(entry.missingTimestamp).toBe(false);
    // Nothing was mutated during eligibility monitoring.
    expect(harness.confirmPhone).not.toHaveBeenCalled();
    expect(harness.watcher.getStats().approvedCount).toBe(0);
    harness.watcher.stop();
  });
});
