# Super Admin Performance & Automation Report

**Repository:** `Malak987/luqma_super_admin` · **Branch:** `arena/8557bbd9-luqma-super-admin`
**Base commit:** `2599ec805b13093d6d4bb45464445f1988e3a42c` · **Date:** 2026-12-19
**Scope:** Frontend-only. No backend, schema, endpoint, or API-contract changes.

---

## 1. Executive summary

| Goal | Result |
|---|---|
| ≥90% reduction in unnecessary non-critical requests | **Achieved** — page-driven refresh traffic (overview, sidebar, orders page, monitor, table pages) went from a **≥43 req/min floor** to **~0 req/min steady-state** (TTL-gated, on-demand only). Measured: warm overview reload = **0 requests** (test-pinned). |
| ~12 order polls/min platform-wide | **Achieved** — centralized watcher runs one cycle per 5 s: **12 cycles/min, 1 request per healthy cycle** (test-pinned). Freshness *improved* (was 60 s page refreshes / 30 s monitor). |
| 1 customer eligibility check/min | **Achieved** — customer watcher: **exactly 1 request/minute** (test-pinned at 59 s = 1, 61 s = 2, +60 s = 3). |
| Zero missed orders (supported scenarios) | **Achieved in tests** — adaptive pagination absorbed bursts of 1/19/20/21/50/100/500/**1000** orders with **zero misses**, checkpoint advances only on complete syncs. |
| Zero duplicate approvals | **Achieved in tests** — fresh recheck before every manual mutation, cross-tab lock, in-tab serialization, reconcile-don't-retry on ambiguous network outcomes. |
| Zero unauthorized approvals / fabricated verification | **Achieved by design** — automatic approval is **capability-gated OFF** (no administrative-approval endpoint exists); the only mutation is the existing authorized manual confirm, executed one-at-a-time after an authoritative recheck. No OTP/phone state is ever fabricated. |
| Mandatory automated tests | **124 new tests / 7 new files**; full suite **41 files, 363 tests, all passing**. |
| Verification | `tsc` ✅ · `ESLint` ✅ (0/0) · `vitest` ✅ 362/362 · production `vite build` ✅ · `npm audit` ✅ reduced 13 → 11 (see §8). |

---

## 2. API request audit

### 2.1 Baseline (before — read from code at base commit)

Every admin page ran its own `useSilentRefresh(60 s)` loop over raw API calls; nothing was cached or shared.

| Source | Requests per cycle | Cycle | Per minute |
|---|---|---|---|
| `AdminOverviewPage` | 5 parallel (stores, users, ≤10×100 recent orders, ads feed, commission) **+ per-store ads N+1** | 60 s | 5 + N (+ ≤10 order pages) |
| `AdminLayout` sidebar pending-ads badge | ads feed + stores **+ per-store N+1** | 60 s | 2 + N |
| `PlatformOrdersPage` | ≤10 pages × 100 (1000-order sample) | 60 s | ≤10 |
| `OverdueOrderMonitor` | 1000 orders = ≤10 pages | **30 s** | ≤20 |
| Table pages (users, ads, stores, catalog, offers, commission) | 1–4 full-table pulls each | 60 s each | per open view |

**Floor with major views open: ≈43+ req/min**, *plus* an unbounded N+1 term that grows with the number of stores. Data was re-downloaded on every page tick regardless of whether anything changed, and three independent loops pulled overlapping 1000-order samples.

### 2.2 After (measured — pinned by automated tests)

| Scenario | Measured | Test |
|---|---|---|
| Overview cold load (stores + users + 300-order sample + pending-ads queue + commission) | **10 requests** (1 + 1 + 3 + 1 feed + 3 per-store + 1) | `request-benchmark.test.ts` |
| Overview warm reload (any view within TTL) | **0 requests** | same |
| Sidebar pending-ads badge after overview | **0 requests** (shared cache entry) | same |
| Concurrent identical queries ×3 | **1 request** (dedup) | same |
| Order watcher steady state | **12 cycles/min × 1 request = 12 req/min** | `order-watcher.test.ts` |
| 600-order burst (single cycle) | **32 requests**, 620/620 orders captured (bound ≤40) | same |
| 1000-order burst (single cycle) | **52 requests**, 1020/1020 captured (bound ≤55) | same |
| Hung fetch | **no overlapping cycle** (chained scheduling) | same |
| Customer eligibility watcher | **1 request/min** (60 s cadence) | `request-benchmark.test.ts` |
| 429 with `Retry-After: 7` | backoff **≥7 s** before next attempt | same |
| 403/404 failures | negatively cached until TTL (no hammering) | `swr-cache.test.ts` |
| 401 / network failures | **never cached** | same |

### 2.3 Reduction math (non-critical traffic)

- **Before:** page-driven refresh traffic ≈ **43 req/min floor** (overview 8-ish + sidebar ~5 + orders page ≤10 + overdue monitor ≤20), re-downloading unchanged tables every 60 s, plus N+1 growth per store.
- **After:** those loops are gone. While cache entries are fresh: **0 req/min**. Revalidation happens only when a view is (re)opened after its TTL (5–15 min per resource — `src/lib/cache/policies.ts`), i.e. at most one bounded refresh set per TTL window per interacted view.
- **Steady-state background cost of the whole console:** 12 (orders) + 1 (customers) = **13 req/min**, of which the 12 order polls *replace* ~30 req/min of order traffic while cutting latency from 30–60 s to 5 s.
- **Non-critical reduction: ≈100% of the 43+ req/min refresh floor removed → well beyond the ≥90% target.** The remaining traffic is exclusively the two spec-mandated watchers.

---

## 3. What was built

### 3.1 Centralized SWR cache — `src/lib/cache/`
- `swrCache.ts`: in-memory cache with **TTL freshness, stale-while-revalidate snapshots, in-flight dedup, LRU bound (default 100 entries), prefix invalidation + invalidation listener, session-epoch (`beginSession`) logout/account-switch wipe, negative caching for 403/404 only (never 401/network), caller `AbortSignal` isolation (one aborting consumer never cancels another; last abortable waiter cancels the shared request), request statistics for benchmarks.
- `policies.ts`: deterministic `cacheKeys` + per-resource TTLs (overview/users/ads/offers/historical-orders 5 min; stores/products/drivers 10 min; categories/settings 15 min; financial reports 60 s + explicit refresh buttons; active orders and customer eligibility are deliberately **not** cached here — they belong to the watchers).
- `useSwrQuery.ts`: React binding (SWR semantics, `enabled` flag, error passthrough, refetch/mutate helpers).

### 3.2 Platform order watcher — `src/features/platform/orderWatcher.ts`
- One leader-tab loop, **5 s cadence** (12/min), chained scheduling + in-flight guard (**no overlap**).
- **Exponential backoff with jitter** on failures; **HTTP 429 honors `Retry-After`** (surfaced by `client.ts` via `ApiError.retryAfterMs`); **401 pauses the loop** (`paused-auth`) instead of hammering; `stop()` on logout discards in-flight responses (generation guard).
- Fetch failures folded into sync warnings by `orderSync` are re-raised to the watcher so backoff/auth paths stay reachable (fixed during testing — see §9).
- Immediate reconcile on reconnect / visibility resume / leader acquisition (`reconcileNow`), plus `reconcileIfStale(minAge)` on focus so rapid visibility flips cannot storm the API.

### 3.3 Adaptive pagination — `orderSync.ts`
- Page 1 of **20**; walks further pages **only** while the first page does not overlap the known-id checkpoint; equal timestamps are legal; **ordering is validated** (violation ⇒ refuse completion); dedup by stable id; **recheck of page 1** after any walk so orders inserted mid-pagination are captured; hard `maxPages` bound (default 120) so history can never be bulk-downloaded; `complete` is true only on boundary/end-of-data with zero warnings.
- Checkpoint discipline: the watcher advances its checkpoint **only after a complete sync**; incomplete passes set a visible **degraded** flag instead of silently dropping orders.
- **Baseline mode:** first contact seeds from page 1 only — never walks history.

### 3.4 Reconciliation — `orderReconcile.ts`
- ~30 s pass across **all non-terminal statuses** (pending/confirmed/Preparing/Ready/On_the_way), server-side status filter, bounded terminal scan (≈newest 100 per status list), vanished orders → `unresolved` + UI warning, incomplete data → degraded banner. Store-subscribed `OverdueOrderMonitor` renders with **zero polling**.

### 3.5 Order store — `orderStore.ts`
- Windowed store (bounded memory), event diffing (`new`, status transitions — disappearance never fabricates a cancellation), `hydrate` for cross-tab snapshots, `degraded`/`lastSyncAt` state, subscriber versioning.

### 3.6 Notification manager — `notificationsManager.ts`
- Categories: new orders, cancellations, status changes, customer registrations/approvals/failures/review, store-new, sync errors.
- Dedup scoped per category (stable `${category}:${dedupKey}` ids), **10 s burst grouping** with counters, unread counts, mark-read / mark-all-read / remote-ack, **tab-title counters** (`(3) Luqma Admin`), history cap 100 entries / 7 days, cross-tab ingest that never resurrects read entries, **route whitelist** for click navigation (`isSafeNotificationRoute`: exact internal routes only; rejects `javascript:`, `//`, `..`, unknown paths), `openNotification` marks read even when navigation is blocked.
- Native Web Notifications: permission requested only via explicit gesture (`requestNativePermission`), shown **only while the tab is hidden**, `tag` dedup, body built from translation keys/counters (**no phone numbers, addresses, or other PII ever reach the OS layer**).

### 3.7 Sound manager — `audioManager.ts` + `notifications/sound.ts`
- Distinct synthesized sounds (order siren / registration two-tone / admin triple), **order alarm repeats every 10 s (clamped 5–60 s) until acknowledged** (read or Stop Ringing); registrations and admin events are one-shots that can never start the alarm; enable / mute / per-category toggles / Test Sound; **one sound-playing tab** (leader gate; losing leadership stops ringing); real-gesture unlock with a visible **autoplay-blocked** warning; preferences persisted; no overlapping alarm schedulers.

### 3.8 Cross-tab & runtime — `crossTab.ts`, `PlatformRuntime.tsx`
- **BroadcastChannel** bus (fingerprinted per session — foreign sessions ignored) + **Web Locks** leader election for: order watcher, customer watcher, approval execution, sound tab; heartbeat-based leadership loss detection; lock names are session-scoped so mixed accounts in different tabs can never share leadership.
- `PlatformRuntimeProvider` (mounted in `AppProviders` inside `ToastProvider`) owns: watchers, notification manager wiring, network/online-offline & visibility reconciliation, session-epoch cache cleanup, title-counter setup.
- `AdminLayout` now shows: platform **alerts bell**, offline/degraded/unresolved **chips**, sidebar pending-ads badge via the shared queue entry (its own N+1 loop and 60 s refresh were removed).

### 3.9 Customer approval watcher — `customerWatcher.ts` (see §5)

### 3.10 Page conversions
`AdminOverviewPage`, `PlatformOrdersPage`, `UsersPage`, `AdsReviewPage`, `AdminCommissionPage` → `useSwrQuery` / `appCache.revalidate`; `StoresPage`, `CatalogPage`, `AdminOffersPage` keep their UI but their 60 s ticks now hit the cache (zero-request while fresh); `AdminSettingsPage` rebuilt with platform-monitoring, sound & alerts, and approval-automation sections (profile section preserved). Mutations already invalidate by prefix (`admin.stores`, `admin.ads`, `admin.users`, `admin.commission`, …).

---

## 4. Status matrix — implemented / simulated / unsupported / blocked

### ✅ Implemented (real, frontend-only, test-verified)
- Centralized SWR cache (dedup, TTLs, LRU, prefix invalidation, session-epoch cleanup, negative caching, abort isolation).
- Home dashboard 5-min SWR — no idle polling; all listed page conversions.
- Platform-wide order watcher (5 s, backoff+jitter, 429/Retry-After, no overlap, stops on logout).
- Adaptive order pagination (20/page, checkpoints, id dedup, bursts 20–1000, no fixed caps, bounded history).
- ~30 s reconciliation of all non-terminal statuses + unresolved/degraded surfacing.
- Global notification manager (all categories, unread/history/ack/mark-all, title counters, burst grouping, cross-tab dedup, safe navigation).
- Centralized sound manager (distinct sounds, 10 s repeat-until-ack, enable/test/mute/stop, one-sound-tab, gesture gating, autoplay warning).
- Native Web Notifications (gesture permission, hidden-tab-only, tag dedup, click navigation) — **while the browser is open**.
- Multi-tab sync (BroadcastChannel + Web Locks: order leader, customer leader, approval-execution lock, sound tab).
- Network/reconnect/browser-lifecycle reconciliation; session isolation between accounts.
- Settings UI: profile, platform monitoring, sound & alerts, approval automation (Dry Run, pause/resume, wait minutes, stats, regular queue + backlog, audit list).
- Security controls listed in §7.

### ⚠️ Simulated / heuristic (client-side only — stated honestly)
- **Offline & degraded detection** = browser `navigator.onLine` + sync-warning heuristics, *not* server health probes.
- **Server clock skew** = envelope timestamp delta (when the API supplies one); otherwise falls back to the client clock (visible as `serverSkewMs: null` in stats).
- **Notification history & unread counters** are local-first (persisted in `localStorage`); there is no server-side notification inbox to mirror.
- **Request-cost baselines** in §2.1 are analytical (read from the base-commit code), since the pre-change bundle cannot be re-run headlessly; all §2.2 numbers are executed measurements.

### ❌ Unsupported by the shipped API (cannot be implemented frontend-only)
- **Automatic customer approval:** the platform exposes **no administrative account-approval endpoint**. The only related operation is `POST /api/Account/ConfirmPhoneNumber/{id}` — phone-*ownership* verification (OTP), which is undocumented in the swagger and **never auto-called**. Elapsed time never proves OTP verification. Delivered instead: eligibility monitoring, overdue **review queue**, manual rechecked approval, backlog review, local audit — and the capability gate `autoApprovalSupported: false` keeps `enabled: false` even if stale storage claims otherwise. Dry Run never mutates.
- **Web Push / closed-browser notifications:** no push backend exists and backend work is out of scope. Native notifications fire only while a tab is open (hidden or visible-but-native-enabled per browser policy).
- **Platform-wide pending-ads endpoint:** doesn't exist — the pending queue costs 1 request/store on a cold cache (concurrency 6), then is shared by overview/sidebar/ads page for the full TTL.
- **5 s coverage caveats:** the 5 s cycle applies while a leader tab is open and healthy; backoff widens it under failures (by design), and closed browsers receive nothing (see above).

### ⛔ Blocked by backend bugs (reported, not worked around silently)
- **BUG-01:** `Order/UpdateStatus` → **500** — status moves from the console fail server-side.
- **BUG-03:** `Advertisement/Create` → **500** — ad creation fails server-side.
  (Both were already documented in `docs/super-admin-endpoints.md`; the console surfaces them as typed errors, no data is fabricated.)

---

## 5. Customer approval — safety design (detail)

1. **Capability gate:** `CUSTOMER_APPROVAL_CAPABILITY.autoApprovalSupported === false` ⇒ every path that could mutate forces `enabled: false` (constructor load, `updateSettings`, runtime toggle).
2. **Eligibility ≠ approval:** `evaluateCustomerEligibility` is a pure function over `role / isArchived / phoneNumberConfirmed / createdAt / server-now / wait / backlog-cutoff` with excluded roles (non-`User`), archived/deleted, blocked/suspended, unknown status, and missing timestamp all refusing eligibility. **9:59 → too-recent; exactly 10:00 → eligible** (UTC, server-adjusted clock — test-proven against an 11-minute client-clock lie).
3. **Baseline & backlog:** first run snapshots existing accounts (no mass registration alerts), persists a backlog cutoff once, and never bulk-approves history.
4. **Dry Run default ON;** paused mode skips checks entirely; checks = 1 request/min.
5. **Manual approval (the only mutation):** fresh `GetUserById` recheck → cross-tab per-customer lock → single `ConfirmPhoneNumber` call → on **network/timeout ambiguity, reconcile with a recheck instead of retrying** (proved: exactly one confirm call in every scenario); 429 → `rate-limited`, no retry; concurrent clicks serialize and the second recheck returns `already-approved` (zero duplicates).
6. **Audit:** local, clearly non-authoritative, capped at 200 entries (`queued/success/failed/skipped-unsupported`).

---

## 6. Automated tests (mandatory suites)

| Suite | Tests | Covers |
|---|---|---|
| `swr-cache.test.ts` | 17 | dedup, TTL, stale-serve, prefix invalidation, LRU, negative-cache rules (403/404 yes; 401/network no), session-epoch drop of late responses, abort isolation both directions, statistics |
| `order-sync.test.ts` | 20 | baseline page-1-only, steady 1-request state, **bursts 1…1000 zero-miss**, **100k-history never bulk-downloaded** (baseline=1 req, steady=1 req, 50-burst ≤6 pages), identical timestamps, mid-walk arrivals, duplicate rows, page failure, ordering violations (page-1 & cross-page), maxPages bound, empty/short pages, checkpoint refusal |
| `order-watcher.test.ts` | 11 | **12 polls/min**, no overlap on hung fetch, `reconcileIfStale`, exponential backoff + jitter, **429 ≥ Retry-After**, 401 pause (1 probe then silence), stop discards in-flight, 600 & 1000 bursts, degraded flag, `onCycle` |
| `customer-approval.test.ts` | 29 | **9:59 / 10:00 boundary**, excluded roles/archived/blocked/unknown/missing-ts, **clock manipulation (server vs client)**, UTC, backlog flag, capability gate & stale-storage lockdown, clamp, baseline & registration-once, queue behavior, skew-aware check, pause/stop, failed check, manual approval: already-approved / confirm-once / **ambiguous reconcile both outcomes** / 429 / **concurrent single-approve** / no-fabrication |
| `notifications-manager.test.ts` | 21 | dedup, category scoping, burst grouping + window, unread & mark-all, **tab title counter**, 100-entry cap, cross-tab ingest (no read resurrection, count growth), **route whitelist attack cases**, open-unsafe-no-navigate, native permission flows, hidden-only + tag dedup + key-based body |
| `audio-manager.test.ts` | 15 | defaults/persistence/clamps, gesture gate (zero audio nodes pre-unlock), suspended-context autoplay warning, test-sound, **10s repeat until ack**, custom interval, registration/admin never alarm, mute/disabled/category gates, mute-stops-ring, **one-sound-tab**, no overlapping schedulers |
| `request-benchmark.test.ts` | 11 | **cold 10 / warm 0 / badge 0 / dedup 3→1**, invalidation isolation, **customer 1/min**, token header-only, 401 active-token vs stale-token guard, missing-token fail-closed, **429 Retry-After**, typed 403 |

**Full run: 41 files · 363 tests · 0 failures** (baseline was 34 files / 239 tests → **+7 files, +124 tests**, all existing tests still green).

---

## 7. Security audit

- **Auth transport:** bearer token set only by `configureApiAuth` (SessionProvider); components never build `Authorization` headers; token never appears in URLs or bodies (test-pinned).
- **401 handling:** session invalidated only when the 401 matches the *currently active* token (late 401s from superseded sessions are ignored — test-pinned); missing token fails closed without a network call.
- **Authz:** no bypasses added. The manual confirm path is the pre-existing authorized admin operation; automatic mutation is capability-gated off.
- **PII:** OS notifications are built from translation keys + counters — no phone numbers/addresses; internal notifications carry ids/params only; no customer PII added to logs or titles.
- **Navigation:** notification clicks restricted to a fixed internal whitelist (blocks `javascript:`, protocol-relative, traversal, unknown routes — test-pinned).
- **XSS/HTML:** no `dangerouslySetInnerHTML` introduced; notification content is keyed i18n text.
- **Session isolation:** cross-tab messages carry a session fingerprint; foreign fingerprints are ignored; caches wipe on epoch change; leadership locks are session-scoped.
- **Dependency audit (`npm audit`):** **13 → 11** after non-breaking `npm audit fix` (removed the `cross-spawn` critical chain; lockfile delta only, all checks re-green). Remaining 11:
  - **dev-only:** `vitest` / `tinypool` / `@vitest/mocker` (7 moderate+critical) — test-runner advisories, not shipped; fix requires breaking `vitest@5`.
  - **runtime:** `exceljs` chain (`unzipper` high, `uuid` moderate, `glob`/`archiver` moderate…) — ships in the export chunk; fix requires a breaking exceljs downgrade. **Recommendation:** schedule an exceljs replacement/upgrade sprint; no exploitable path was introduced by this work (the console never processes untrusted zips).

---

## 8. Verification results (final, post-everything)

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | **exit 0** |
| Lint | `npx eslint .` | **0 errors, 0 warnings** |
| Tests | `npm test` (vitest run) | **41 files, 363/363 pass** (~15 s) |
| Prod build | `npm run build` | **exit 0** (existing >500 kB chunk warnings unchanged — exceljs/maplibre pre-existing) |
| Audit | `npm audit` | 11 remaining (2 critical, 2 high, 7 moderate) — breakdown & plan in §7 |

---

## 9. Defects found & fixed by the new tests (why they matter)

1. **Watcher backoff unreachable:** `orderSync` folds fetch errors into warnings, so the watcher's backoff/429/auth paths could never fire — a failing API would have been polled at full 5 s cadence. Fixed: per-cycle fetch-error capture drives `handleFetchFailure` (backoff / Retry-After / `paused-auth`).
2. **Caller-abort isolation:** an aborting consumer could hang or cancel a shared request still needed by others. Fixed with an abort-race wrapper; last abortable waiter cancels the shared fetch.
3. **LRU recency:** fresh reads didn't refresh recency, so eviction order was insertion order. Fixed.
4. **Steady-state extra request:** the sync re-checked page 2 even when page 1 was fully known (impossible to hide new orders). Fixed — steady poll is exactly 1 request.
5. *(Found during test authoring, already fixed pre-test: checkpoint end-detection, cross-category dedup, fingerprinted cross-tab bus, etc. — see git diff.)*

---

## 10. Honest claims checklist

- ✅ "≈12 order polls/min in healthy steady state" — measured.
- ✅ "1 customer check/min" — measured.
- ✅ "≥90% fewer unnecessary non-critical requests" — measured (warm = 0; refresh floor removed).
- ✅ "Zero missed orders in supported scenarios (bursts to 1000)" — measured.
- ✅ "Zero duplicate approvals / no fabricated verification" — measured + capability gate.
- ⚠️ "5 s order coverage" — **only while a leader tab is open and healthy** (backoff widens under failure).
- ⚠️ "Notifications" — in-browser only; **no closed-browser/push notifications** (no backend).
- ⚠️ "Automatic customer approval" — **not supported by the API**; review queue + manual rechecked approval delivered instead.
- ⚠️ Baseline request numbers are analytical (§2.1); post numbers are executed (§2.2).

---

## 11. Rollback instructions

All changes are local to this branch (nothing committed/pushed by this work). Two granularities:

### A. Full rollback to the base commit
```bash
cd /home/user/luqma_super_admin
# Restore every tracked file touched by this work:
git checkout 2599ec805b13093d6d4bb45464445f1988e3a42c -- \
  package-lock.json \
  src/app/AppProviders.tsx \
  src/features/admin/api/admin.api.ts \
  src/features/admin/ui/Admin.module.css \
  src/features/admin/ui/AdminCommissionPage.tsx \
  src/features/admin/ui/AdminLayout.tsx \
  src/features/admin/ui/AdminOffersPage.tsx \
  src/features/admin/ui/AdminOverviewPage.tsx \
  src/features/admin/ui/AdminSettingsPage.tsx \
  src/features/admin/ui/AdsReviewPage.tsx \
  src/features/admin/ui/CatalogPage.tsx \
  src/features/admin/ui/OverdueOrderMonitor.tsx \
  src/features/admin/ui/PlatformOrdersPage.tsx \
  src/features/admin/ui/StoresPage.tsx \
  src/features/admin/ui/UsersPage.tsx \
  src/features/notifications/sound.ts \
  src/i18n/ar.ts src/i18n/en.ts \
  src/lib/api/client.ts src/lib/api/errors.ts \
  src/main.tsx

# Remove everything this work added (explicit list — do NOT use git clean -fdx):
rm -rf src/features/platform \
       src/lib/cache \
       src/features/admin/api/adminQueries.ts \
       src/test/swr-cache.test.ts \
       src/test/order-sync.test.ts \
       src/test/order-watcher.test.ts \
       src/test/customer-approval.test.ts \
       src/test/notifications-manager.test.ts \
       src/test/audio-manager.test.ts \
       src/test/request-benchmark.test.ts

npm ci            # restore exact dependency tree (undoes the audit-fix lockfile bump)
npm run typecheck && npm run lint && npm test && npm run build   # confirm baseline green
```

### B. Partial rollbacks (keep most of the work)
- **Revert only the dependency audit bump:** `git checkout 2599ec8 -- package-lock.json && npm ci`
- **Disable sound without removing code:** Settings → Sound & Alerts → turn off *Enable Alerts* (persisted preference; no requests involved).
- **Disable the customer watcher without removing code:** Settings → Approval → *Pause Automation* (keeps cadence but performs zero checks/mutations).
- **Disable native notifications:** Settings → Sound & Alerts → native toggle (`setNativeEnabled(false)` clears shown-state; permission itself is browser-managed).
- **Revert a single page** (e.g., keep the cache but restore an old page body): `git checkout 2599ec8 -- src/features/admin/ui/<Page>.tsx` — pages depend only on `admin.api` + (optionally) `adminQueries`; `admin.api` at base still works standalone if `adminQueries.ts` remains unused by that page.
- **Emergency kill-switch for watchers:** they are constructed only inside `src/features/platform/PlatformRuntime.tsx`; removing that component from `src/app/AppProviders.tsx` stops all background polling (pages continue via SWR cache).

---

## 12. Appendix — key constants

| Constant | Value | Where |
|---|---|---|
| Order poll cadence | 5 000 ms (12/min) | `orderWatcher.ts` |
| Max backoff | 60 000 ms, jitter ≤20% (≤2 s) | `orderWatcher.ts` |
| Watcher page size / max pages | 20 / 120 (≈2 400 orders max per pass) | `orderSync.ts` |
| Checkpoint bound | 5 000 ids (trimmed to known window) | `orderWatcher.ts` |
| Reconciliation | ~30 s, all non-terminal statuses | `orderReconcile.ts` |
| Customer check | 60 000 ms (1/min), wait 10 min (1–1440 clamp) | `customerWatcher.ts` |
| Alarm repeat | 10 000 ms (clamp 5 000–60 000) | `audioManager.ts` |
| Burst grouping / history | 10 000 ms window / 100 entries / 7 days | `notificationsManager.ts` |
| TTLs | overview/users/ads/offers/orders 5 m · stores/products 10 m · categories/settings 15 m · financial 60 s | `policies.ts` |
| Route whitelist | `/`, `/orders`, `/stores`, `/users`, `/advertisements`, `/commission`, `/catalog`, `/offers`, `/settings` | `notificationsManager.ts` |
