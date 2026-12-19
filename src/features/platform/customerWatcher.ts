import { isApiError } from '../../lib/api/errors';
import { APPROVAL_LOCK_PREFIX, withExclusiveLock } from './crossTab';

/**
 * Centralized Customer Approval Watcher (frontend-only).
 *
 * CAPABILITY FINDING (verified against the shipped API contract):
 * The platform exposes NO administrative account-approval endpoint. The
 * only related operation is `POST /api/Account/ConfirmPhoneNumber/{id}` —
 * phone-OWNERSHIP verification. Administrative approval is not proof of
 * phone ownership, and elapsed time never proves OTP verification, so this
 * watcher NEVER auto-executes it. Instead it provides:
 *
 * - a lightweight 60-second eligibility monitor (server-timestamp based),
 * - an overdue-customer REVIEW QUEUE with a manual, rechecked approval
 *   action (the existing authorized admin operation, one customer at a
 *   time, cross-tab locked, ambiguous responses reconciled before any
 *   retry),
 * - a separately reviewed historical BACKLOG,
 * - a local (clearly non-authoritative) audit log,
 * - Dry Run semantics: eligibility identification without any mutation.
 *
 * Automation stays disabled by default; even if stale storage claimed it
 * was enabled, the capability gate below blocks every automatic mutation.
 */

export const CUSTOMER_APPROVAL_CAPABILITY = {
  autoApprovalSupported: false,
  /** i18n key explaining why the automatic toggle is unavailable. */
  reasonKey: 'platform.approval.unsupportedReason' as const,
} as const;

export interface CustomerAutomationSettings {
  /** Master switch for automatic approval — gated by capability. */
  enabled: boolean;
  /** Identify eligible customers without changing anything (default on). */
  dryRun: boolean;
  /** Waiting period before a new customer becomes reviewable. */
  waitMinutes: number;
  paused: boolean;
  /**
   * Server-time cutoff (ms) separating the historical backlog (accounts
   * already unconfirmed when monitoring first ran) from new registrations.
   */
  backlogCutoffMs: number | null;
}

export interface ReviewQueueEntry {
  id: string;
  userName: string | null;
  email: string | null;
  registeredAtMs: number | null;
  ageMs: number | null;
  /** Historical account predating monitoring — separate backlog review. */
  backlog: boolean;
  /** phoneNumberConfirmed === null: status cannot be established. */
  unknownStatus: boolean;
  /** No authoritative registration timestamp — manual review only. */
  missingTimestamp: boolean;
}

export interface CustomerWatcherStats {
  running: boolean;
  checks: number;
  requests: number;
  lastCheckAt: number | null;
  nextCheckAt: number | null;
  queueCount: number;
  backlogCount: number;
  unknownStatusCount: number;
  missingTimestampCount: number;
  /** Successful approvals executed through the manual queue flow. */
  approvedCount: number;
  failedCount: number;
  /** Estimated server−client clock offset from envelope timestamps (ms). */
  serverSkewMs: number | null;
}

export type EligibilityReason =
  | 'eligible'
  | 'not-customer'
  | 'archived'
  | 'already-approved'
  | 'status-unknown'
  | 'missing-timestamp'
  | 'too-recent'
  | 'suspended-or-blocked';

export interface EligibilityVerdict {
  reason: EligibilityReason;
  eligible: boolean;
  registeredAtMs: number | null;
  ageMs: number | null;
  backlog: boolean;
}

export interface EligibilityInput {
  /** Customer-role flags as parsed from GetAllUsers. */
  role: string | null;
  isArchived: boolean | null;
  phoneNumberConfirmed: boolean | null;
  createdAtMs: number | null;
  /** Server-adjusted current time (UTC ms). */
  nowMs: number;
  waitMs: number;
  backlogCutoffMs: number | null;
  /** Suspicious/blocked markers when the API supplies them. */
  isBlocked?: boolean | null;
  isSuspended?: boolean | null;
  isDeleted?: boolean | null;
}

/**
 * Pure eligibility evaluation. Uses authoritative server timestamps
 * (caller passes server-adjusted `nowMs`); UTC arithmetic only. Never
 * treats elapsed time as proof of phone ownership — `eligible` here means
 * "reviewable by an administrator", not "approved".
 */
export function evaluateCustomerEligibility(input: EligibilityInput): EligibilityVerdict {
  const base = { registeredAtMs: input.createdAtMs, ageMs: null as number | null, backlog: false };

  if (input.role !== 'User') {
    return { ...base, reason: 'not-customer', eligible: false };
  }
  if (input.isArchived === true || input.isDeleted === true) {
    return { ...base, reason: 'archived', eligible: false };
  }
  if (input.isBlocked === true || input.isSuspended === true) {
    return { ...base, reason: 'suspended-or-blocked', eligible: false };
  }
  if (input.phoneNumberConfirmed === true) {
    return { ...base, reason: 'already-approved', eligible: false };
  }
  if (input.phoneNumberConfirmed === null) {
    // Status cannot be established from the API — manual review only.
    return { ...base, reason: 'status-unknown', eligible: false };
  }
  if (input.createdAtMs === null) {
    // No authoritative registration timestamp — never eligible.
    return { ...base, reason: 'missing-timestamp', eligible: false };
  }

  const ageMs = input.nowMs - input.createdAtMs;
  const backlog =
    input.backlogCutoffMs !== null && input.createdAtMs < input.backlogCutoffMs;

  if (ageMs < input.waitMs) {
    return { ...base, ageMs, reason: 'too-recent', eligible: false };
  }

  return {
    reason: 'eligible',
    eligible: true,
    registeredAtMs: input.createdAtMs,
    ageMs,
    backlog,
  };
}

/* ------------------------------ audit log ------------------------------ */

export interface ApprovalAuditEntry {
  customerId: string;
  registeredAtMs: number | null;
  attemptedAtMs: number;
  result: 'queued' | 'success' | 'failed' | 'skipped-unsupported';
  reason: string | null;
  action: 'automatic' | 'manual';
  actor: string | null;
  /** Frontend-only log — local and NON-authoritative. */
  local: true;
}

const SETTINGS_KEY = 'luqma.platform.customerAutomation.v1';
const AUDIT_KEY = 'luqma.platform.approvalAudit.v1';
const QUEUE_KEY = 'luqma.platform.customerQueue.v1';
const MAX_AUDIT = 200;
const DEFAULT_WAIT_MINUTES = 10;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readJson<T>(storage: StorageLike | null, key: string, fallback: T): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(storage: StorageLike | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode — state stays in memory */
  }
}

export function loadAutomationSettings(storage: StorageLike | null = defaultStorage()): CustomerAutomationSettings {
  const parsed = readJson<Partial<CustomerAutomationSettings>>(storage, SETTINGS_KEY, {});
  return {
    // Automatic mutations are OFF and gated by capability regardless of
    // any persisted value — stale storage can never enable them.
    enabled: false,
    dryRun: parsed.dryRun ?? true,
    waitMinutes:
      typeof parsed.waitMinutes === 'number' && parsed.waitMinutes >= 1 && parsed.waitMinutes <= 1440
        ? Math.round(parsed.waitMinutes)
        : DEFAULT_WAIT_MINUTES,
    paused: parsed.paused ?? false,
    backlogCutoffMs: typeof parsed.backlogCutoffMs === 'number' ? parsed.backlogCutoffMs : null,
  };
}

export function saveAutomationSettings(
  settings: CustomerAutomationSettings,
  storage: StorageLike | null = defaultStorage(),
): void {
  writeJson(storage, SETTINGS_KEY, { ...settings, enabled: false });
}

/* --------------------------- watcher wiring ---------------------------- */

export interface CustomerWatcherDeps {
  /** Raw envelope fetch: users plus the server timestamp for clock skew. */
  fetchUsers: () => Promise<{ users: import('../admin/domain/admin').AdminUser[]; serverTimeMs: number | null }>;
  /** Fresh authoritative recheck immediately before a mutation. */
  getUser: (id: string) => Promise<import('../admin/domain/admin').AdminUser | null>;
  /** The EXISTING authorized manual operation (phone confirmation). */
  confirmPhone: (id: string) => Promise<void>;
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  unschedule?: (handle: ReturnType<typeof setTimeout>) => void;
  storage?: StorageLike | null;
  onQueueChange?: (queue: ReviewQueueEntry[]) => void;
  onStatsChange?: (stats: CustomerWatcherStats) => void;
  /** Emitted for the notification manager (registration, review, results). */
  onEvent?: (event: CustomerWatcherEvent) => void;
}

export type CustomerWatcherEvent =
  | { kind: 'customer-registered'; user: import('../admin/domain/admin').AdminUser }
  | { kind: 'review-needed'; entry: ReviewQueueEntry }
  | { kind: 'approval-success'; customerId: string; manual: boolean }
  | { kind: 'approval-failed'; customerId: string; reason: string }
  | { kind: 'check-failed'; reason: string };

export class CustomerWatcher {
  private readonly deps: CustomerWatcherDeps;
  private settings: CustomerAutomationSettings;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private inFlight = false;
  private generation = 0;
  private checks = 0;
  private requests = 0;
  private lastCheckAt: number | null = null;
  private nextCheckAt: number | null = null;
  private serverSkewMs: number | null = null;
  private approvedCount = 0;
  private failedCount = 0;
  private baselineIds: Set<string> | null = null;
  private queue: ReviewQueueEntry[] = [];
  private knownQueueIds = new Set<string>();
  private audit: ApprovalAuditEntry[] = [];
  /** In-tab serialization so two clicks can never race one mutation. */
  private mutationChain: Promise<unknown> = Promise.resolve();

  private storage: StorageLike | null;

  constructor(deps: CustomerWatcherDeps) {
    this.deps = deps;
    this.storage = deps.storage !== undefined ? deps.storage : defaultStorage();
    this.settings = loadAutomationSettings(this.storage);
    this.audit = readJson<ApprovalAuditEntry[]>(this.storage, AUDIT_KEY, []).slice(0, MAX_AUDIT);
    this.queue = readJson<ReviewQueueEntry[]>(this.storage, QUEUE_KEY, []);
    this.knownQueueIds = new Set(this.queue.map((entry) => entry.id));
  }

  getSettings(): CustomerAutomationSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<CustomerAutomationSettings>): CustomerAutomationSettings {
    const next: CustomerAutomationSettings = { ...this.settings, ...patch, enabled: false };
    // Capability gate: automatic approval can never be switched on.
    if (!CUSTOMER_APPROVAL_CAPABILITY.autoApprovalSupported) next.enabled = false;
    if (patch.waitMinutes !== undefined) {
      next.waitMinutes = Math.min(1440, Math.max(1, Math.round(patch.waitMinutes)));
    }
    this.settings = next;
    saveAutomationSettings(next, this.storage);
    return { ...next };
  }

  getQueue(): ReviewQueueEntry[] {
    return [...this.queue];
  }

  getAudit(): ApprovalAuditEntry[] {
    return [...this.audit];
  }

  getStats(): CustomerWatcherStats {
    const backlog = this.queue.filter((entry) => entry.backlog).length;
    const unknown = this.queue.filter((entry) => entry.unknownStatus).length;
    const missing = this.queue.filter((entry) => entry.missingTimestamp).length;
    return {
      running: this.running,
      checks: this.checks,
      requests: this.requests,
      lastCheckAt: this.lastCheckAt,
      nextCheckAt: this.nextCheckAt,
      queueCount: this.queue.length - backlog,
      backlogCount: backlog,
      unknownStatusCount: unknown,
      missingTimestampCount: missing,
      approvedCount: this.approvedCount,
      failedCount: this.failedCount,
      serverSkewMs: this.serverSkewMs,
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation += 1;
    void this.runCheck();
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.timer !== null) {
      if (this.deps.unschedule) this.deps.unschedule(this.timer);
      else clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextCheckAt = null;
    this.emitStats();
  }

  /** Public entry for reconnect / resume / manual "check now". */
  checkNow(): Promise<void> {
    if (!this.running) return Promise.resolve();
    if (this.timer !== null) {
      if (this.deps.unschedule) this.deps.unschedule(this.timer);
      else clearTimeout(this.timer);
      this.timer = null;
    }
    return this.runCheck();
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private scheduleNext(): void {
    const generation = this.generation;
    const delay = 60_000; // spec default: one eligibility cycle per minute
    this.nextCheckAt = this.now() + delay;
    this.timer = (this.deps.schedule ?? setTimeout)(() => {
      this.timer = null;
      if (generation !== this.generation || !this.running) return;
      void this.runCheck();
    }, delay);
    this.emitStats();
  }

  private async runCheck(): Promise<void> {
    if (this.inFlight || !this.running) return;
    const generation = this.generation;
    // Pause Automation: the timer keeps cadence but performs no checks and
    // no mutations until resumed.
    if (this.settings.paused) {
      this.scheduleNext();
      return;
    }
    this.inFlight = true;
    try {
      const { users, serverTimeMs } = await this.deps.fetchUsers();
      this.requests += 1;
      if (generation !== this.generation || !this.running) return;

      const clientNow = this.now();
      if (serverTimeMs !== null && Number.isFinite(serverTimeMs)) {
        this.serverSkewMs = serverTimeMs - clientNow;
      }
      const serverNow = clientNow + (this.serverSkewMs ?? 0);

      // First check establishes the baseline: pre-existing accounts never
      // fire registration notifications (unless genuinely <2 min old), and
      // the historical backlog cutoff is persisted once.
      const firstRun = this.baselineIds === null;
      if (firstRun) {
        this.baselineIds = new Set(users.map((user) => user.id));
        if (this.settings.backlogCutoffMs === null) {
          this.settings = { ...this.settings, backlogCutoffMs: serverNow };
          saveAutomationSettings(this.settings, this.storage);
        }
      }

      const waitMs = this.settings.waitMinutes * 60_000;
      const nextQueue: ReviewQueueEntry[] = [];
      const newEvents: CustomerWatcherEvent[] = [];

      for (const user of users) {
        const wasKnown = this.baselineIds!.has(user.id);
        const newlySeen = firstRun || !wasKnown;
        this.baselineIds!.add(user.id);
        if (newlySeen) {
          const createdAtMs = user.createdAt ? Date.parse(user.createdAt) : null;
          const freshRegistration =
            user.role === 'User' &&
            createdAtMs !== null &&
            serverNow - createdAtMs <= 2 * 60_000;
          if (freshRegistration) {
            newEvents.push({ kind: 'customer-registered', user });
          }
        }

        if (user.role !== 'User') continue;
        const verdict = evaluateCustomerEligibility({
          role: user.role,
          isArchived: user.isArchived,
          phoneNumberConfirmed: user.phoneNumberConfirmed,
          createdAtMs: user.createdAt ? Date.parse(user.createdAt) : null,
          nowMs: serverNow,
          waitMs,
          backlogCutoffMs: this.settings.backlogCutoffMs,
        });

        if (verdict.reason === 'eligible') {
          const entry: ReviewQueueEntry = {
            id: user.id,
            userName: user.userName,
            email: user.email,
            registeredAtMs: verdict.registeredAtMs,
            ageMs: verdict.ageMs,
            backlog: verdict.backlog,
            unknownStatus: false,
            missingTimestamp: false,
          };
          nextQueue.push(entry);
          if (!this.knownQueueIds.has(entry.id)) {
            newEvents.push({ kind: 'review-needed', entry });
            this.appendAudit({
              customerId: entry.id,
              registeredAtMs: entry.registeredAtMs,
              attemptedAtMs: serverNow,
              result: 'queued',
              reason: verdict.backlog ? 'backlog' : 'overdue',
              action: 'automatic',
              actor: null,
              local: true,
            });
          }
        } else if (verdict.reason === 'status-unknown' || verdict.reason === 'missing-timestamp') {
          // Surface accounts whose state cannot be established — manual
          // review only, never mutation candidates.
          const createdAtMs = user.createdAt ? Date.parse(user.createdAt) : null;
          if (createdAtMs === null || serverNow - createdAtMs >= waitMs) {
            nextQueue.push({
              id: user.id,
              userName: user.userName,
              email: user.email,
              registeredAtMs: createdAtMs,
              ageMs: createdAtMs === null ? null : serverNow - createdAtMs,
              backlog: createdAtMs !== null && this.settings.backlogCutoffMs !== null && createdAtMs < this.settings.backlogCutoffMs,
              unknownStatus: verdict.reason === 'status-unknown',
              missingTimestamp: verdict.reason === 'missing-timestamp',
            });
          }
        }
      }

      this.queue = nextQueue;
      this.knownQueueIds = new Set(nextQueue.map((entry) => entry.id));
      writeJson(this.storage, QUEUE_KEY, this.queue);

      this.checks += 1;
      this.lastCheckAt = clientNow;
      for (const event of newEvents) this.deps.onEvent?.(event);
      this.deps.onQueueChange?.(this.getQueue());
      this.emitStats();

      // AUTOMATIC APPROVAL: capability-gated off. Even when settings claim
      // enabled=true (stale storage), the gate below never executes.
      if (
        CUSTOMER_APPROVAL_CAPABILITY.autoApprovalSupported &&
        this.settings.enabled &&
        !this.settings.paused &&
        !this.settings.dryRun
      ) {
        // Unreachable today — the supported-capability path would live here.
        this.appendAudit({
          customerId: '-',
          registeredAtMs: null,
          attemptedAtMs: serverNow,
          result: 'skipped-unsupported',
          reason: 'capability-gate',
          action: 'automatic',
          actor: null,
          local: true,
        });
      }
    } catch (error) {
      if (generation === this.generation) {
        this.deps.onEvent?.({
          kind: 'check-failed',
          reason: isApiError(error) ? error.kind : 'error',
        });
      }
    } finally {
      this.inFlight = false;
      if (generation === this.generation && this.running) this.scheduleNext();
    }
  }

  /**
   * Manual approval from the review queue. Rechecks the authoritative
   * status immediately before acting, holds a cross-tab per-customer lock,
   * and reconciles instead of blindly retrying after an ambiguous failure.
   */
  approveManually(customerId: string): Promise<{ ok: boolean; reason: string }> {
    const task = async (): Promise<{ ok: boolean; reason: string }> => {
      const generation = this.generation;
      try {
        const fresh = await this.deps.getUser(customerId);
        this.requests += 1;
        if (!fresh) return { ok: false, reason: 'not-found' };
        if (fresh.phoneNumberConfirmed === true) {
          // Someone (another tab / manual action elsewhere) already did it.
          this.removeFromQueue(customerId);
          return { ok: true, reason: 'already-approved' };
        }
        if (fresh.role !== 'User' || fresh.isArchived === true) {
          return { ok: false, reason: 'ineligible' };
        }

        try {
          await this.deps.confirmPhone(customerId);
          this.requests += 1;
        } catch (error) {
          if (isApiError(error) && (error.kind === 'network' || error.kind === 'timeout')) {
            // AMBIGUOUS outcome: the request may have been applied.
            // Reconcile the authoritative state before any decision —
            // never retry the mutation blindly.
            const reconciled = await this.deps.getUser(customerId).catch(() => null);
            this.requests += 1;
            if (reconciled?.phoneNumberConfirmed === true) {
              this.recordSuccess(customerId, fresh.createdAt ? Date.parse(fresh.createdAt) : null, true);
              return { ok: true, reason: 'reconciled-success' };
            }
            this.recordFailure(customerId, isApiError(error) ? error.kind : 'network');
            return { ok: false, reason: 'network' };
          }
          if (isApiError(error) && error.status === 429) {
            this.recordFailure(customerId, 'rate-limited');
            return { ok: false, reason: 'rate-limited' };
          }
          this.recordFailure(customerId, isApiError(error) ? error.kind : 'failed');
          return { ok: false, reason: isApiError(error) ? error.kind : 'failed' };
        }

        if (generation !== this.generation) {
          // Session changed mid-flight — do not touch local state further.
          return { ok: true, reason: 'completed-during-session-change' };
        }
        this.recordSuccess(customerId, fresh.createdAt ? Date.parse(fresh.createdAt) : null, true);
        return { ok: true, reason: 'confirmed' };
      } catch (error) {
        this.recordFailure(customerId, isApiError(error) ? error.kind : 'failed');
        return { ok: false, reason: isApiError(error) ? error.kind : 'failed' };
      }
    };

    const run = this.mutationChain.then(
      () => withExclusiveLock(`${APPROVAL_LOCK_PREFIX}${customerId}`, task),
      () => withExclusiveLock(`${APPROVAL_LOCK_PREFIX}${customerId}`, task),
    );
    const settled = run;
    this.mutationChain = settled.catch(() => undefined);
    return settled;
  }

  private recordSuccess(customerId: string, registeredAtMs: number | null, manual: boolean): void {
    this.approvedCount += 1;
    this.removeFromQueue(customerId);
    this.appendAudit({
      customerId,
      registeredAtMs,
      attemptedAtMs: this.now(),
      result: 'success',
      reason: null,
      action: manual ? 'manual' : 'automatic',
      actor: null,
      local: true,
    });
    this.deps.onEvent?.({ kind: 'approval-success', customerId, manual });
    this.emitStats();
  }

  private recordFailure(customerId: string, reason: string): void {
    this.failedCount += 1;
    this.appendAudit({
      customerId,
      registeredAtMs: null,
      attemptedAtMs: this.now(),
      result: 'failed',
      reason,
      action: 'manual',
      actor: null,
      local: true,
    });
    this.deps.onEvent?.({ kind: 'approval-failed', customerId, reason });
    this.emitStats();
  }

  private removeFromQueue(customerId: string): void {
    const next = this.queue.filter((entry) => entry.id !== customerId);
    if (next.length === this.queue.length) return;
    this.queue = next;
    this.knownQueueIds.delete(customerId);
    writeJson(this.storage, QUEUE_KEY, this.queue);
    this.deps.onQueueChange?.(this.getQueue());
  }

  private appendAudit(entry: ApprovalAuditEntry): void {
    this.audit = [entry, ...this.audit].slice(0, MAX_AUDIT);
    writeJson(this.storage, AUDIT_KEY, this.audit);
  }

  private emitStats(): void {
    this.deps.onStatsChange?.(this.getStats());
  }
}
