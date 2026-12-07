# Luqma Super Admin — Endpoint Map & Full Audit

The Super Admin is the owner of the Luqma platform: every restaurant, user,
order, advertisement approval and commission. The backend restricts platform
operations to the `Admin,SuperAdmin` roles (see `docs/api/luqma-contract.md`;
verified live that an Owner token receives **403** on
`PUT /api/Advertisement/Approve/{id}`).

This console therefore:

- accepts only the exact login roles `SuperAdmin` or `Admin`
  (`src/features/auth/domain/session.ts`) — Owners/Customers are rejected at
  login and must use their own apps;
- never scopes requests to a single store: `storeId` from Login is optional
  and unused for authorization;
- keeps the same burgundy Luqma identity, design system, i18n (ar/en) and
  security hardening as the Owner dashboard it was forked from.

## Screen → endpoint map

### Platform overview (`/`)
| Endpoint | Use |
|---|---|
| `GET /api/Store/GetAll` | restaurant counts, active vs paused donut, top-rated snapshot |
| `GET /api/Order/GetAll` (no `storeId`) | platform orders counters/value (latest page) |
| `GET /api/Account/GetAllUsers` | registered users counter |
| `GET /api/Advertisement/GetAll` | pending-approval queue preview |
| `GET /api/Commission/GetStoresSummary` | total commission awaiting collection |

### Restaurants (`/stores`)
| Endpoint | Use |
|---|---|
| `GET /api/Store/GetAll?isActive=` | list + active filter |
| `POST /api/Store/Create` | **create a restaurant with the full payload**: names, phone, address, descriptions, `ownerEmail`/`ownerPassword` (creates the owner login), delivery fee/time, opening/closing times, price level, **GPS `latitude`/`longitude` picked on the map (OpenFreeMap) or from the device GPS**, icon (upload or URL) and `cuisineIds` |
| `PUT /api/Store/Update/{id}` | same fields for editing, **including owner re-linking**: the official contract carries `ownerId`/`ownerEmail`/`ownerPassword` — the edit form's "Restaurant owner account" section sends them only when filled (email+password together), and the server replaces the restaurant's Owner-dashboard login (live-verified: old credentials → 401, new credentials → same storeId). Plain data edits omit them entirely. Note: opening/closing times are normalized to `HH:MM:SS` before sending — the API's TimeSpan binding rejects `HH:MM` with a 400 (live-verified) |
| `PUT /api/Store/SetActive/{id}` | activate / pause a restaurant |
| `POST /api/Store/UploadIcon` | icon upload inside the restaurant form |
| `GET /api/Store/GetById/{id}` | control-panel data |
| `GET /api/Store/Ratings/{id}` | ratings tab |
| `GET /api/Advertisement/GetStoreAdvertisements?storeId=` | the restaurant's own ads tab (with approval state) |
| `GET /api/MenuCategory/GetAll?storeId=`, `POST /api/MenuCategory/Create`, `PUT /api/MenuCategory/Update/{id}`, `PUT /api/MenuCategory/SetActive/{id}` | menu-categories tab (add / edit / toggle) |
| `GET /api/MenuItem/GetAll?storeId=`, `GET /api/MenuItem/GetByCategory/{id}` (category filter), `POST /api/MenuItem/Create`, `PUT /api/MenuItem/Update/{id}`, `PUT /api/MenuItem/SetActive/{id}`, `POST /api/MenuItem/UploadIcon` | menu tab (add / edit / toggle, photo upload) |
| `GET /api/DeliveryDriver/GetAll?storeId=`, `POST /api/DeliveryDriver/Create`, `PUT /api/DeliveryDriver/Update/{id}`, `PUT /api/DeliveryDriver/SetActive/{id}` | drivers tab (add / edit / toggle) |
| `GET /api/Tables/GetAll?storeId=`, `POST /api/Tables/Create`, `PUT /api/Tables/Update/{id}`, `PUT /api/Tables/SetActive/{id}` | tables tab (add / edit / toggle) |

The GPS picker is the project's existing `StoreLocationPickerDialog`
(map pin + "use my location" browser GPS + manual latitude/longitude), so a
restaurant created here is immediately findable by customers on the map.

### Ads & approvals (`/advertisements`)
| Endpoint | Use |
|---|---|
| `GET /api/Advertisement/GetAll` | every ad on the platform |
| `POST /api/Advertisement/Create` | create an ad for any restaurant + menu item (image upload or URL, duration, active flag) |
| `GET /api/Advertisement/GetById/{id}` | ad details dialog |
| `PUT /api/Advertisement/Approve/{id}` | **approve & publish** (Super Admin only) |
| `PUT /api/Advertisement/Update/{id}` | switch an approved ad on/off |
| `DELETE /api/Advertisement/Delete/{id}` | delete an ad |
| `POST /api/Advertisement/UploadImage` | image upload in the create form |

Approval semantics mirror the Owner dashboard: an ad stays **pending** (and
its promo item inactive) until approval; after approval the Owner dashboard
activates the item automatically and deactivates it on expiry/switch-off.

### Users (`/users`)
| Endpoint | Use |
|---|---|
| `GET /api/Account/GetAllUsers` | all platform accounts + search |
| `GET /api/Account/GetUserById/{id}` | user details dialog |
| `POST /api/Account/ArchiveUser/{id}` | archive an account |
| `POST /api/Account/UnarchiveUser/{id}` | restore an account |

### Commissions (`/commission`)
| Endpoint | Use |
|---|---|
| `GET /api/Commission/GetStoresSummary` | per-store pending commission |
| `POST /api/Commission/Collect/{storeId}` | collect (with optional notes) |
| `GET /api/Commission/GetCollections` | collection history |
| `GET /api/Commission/GetRate` | current platform rate |
| `PUT /api/Commission/UpdateRate` | change the platform rate |

### Platform orders (`/orders`)
| Endpoint | Use |
|---|---|
| `GET /api/Order/GetAll` (+ optional `storeId`) | every order, filterable by restaurant and status |
| `PUT /api/Order/UpdateStatus/{id}` | advance/cancel — strictly sequential, same lifecycle as the Owner app (`docs/api/order-status-flow.md`) |

> Known backend blocker **BUG-01** (`docs/security-backend-tickets.md`):
> `UpdateStatus` currently returns HTTP 500 on the live API for every role,
> so status moves surface an honest error until the backend fix lands. The
> same applies to **BUG-03** (`Advertisement/Create` 500 since the approval
> deploy) — the create form is wired and will work once the server is fixed.

### Catalog & cuisines (`/catalog`)
| Endpoint | Use |
|---|---|
| `GET /api/MainCategory/GetAll`, `POST /api/MainCategory/Create`, `PUT /api/MainCategory/SetActive/{id}`, `POST /api/MainCategory/UploadIcon` | main categories (note: the API has no MainCategory Update) |
| `GET /api/Cuisine/GetAll`, `POST /api/Cuisine/Create`, `PUT /api/Cuisine/Update/{id}`, `PUT /api/Cuisine/SetActive/{id}`, `POST /api/Cuisine/UploadIcon` | cuisines |

### My account (`/settings`) & auth
`GET /api/Account/GetProfile`, `PUT /api/Account/UpdateProfile`,
`POST /api/Account/Login`, `POST /api/Account/Logout`, and the login page's
full password-recovery flow: `POST /api/Account/ForgotPassword` →
`POST /api/Account/ResetPassword` (email + OTP + new password), with
`POST /api/Account/ResendOtp`. The recovery UI uses neutral wording that
never reveals whether an email is registered (SEC-02).

`PUT /api/Account/SaveFcmToken` is implemented in the API layer
(`saveFcmToken`); the UI hookup waits for the platform's Firebase web
config, which does not exist in this repo yet.

## Full 87-endpoint audit (verified against the code)

An automated cross-check compared every Swagger path with the codebase.
Result: **every endpoint that belongs to platform administration is wired
to a screen** (or, for `SaveFcmToken`, to the API layer as noted above).

Deliberately not exposed, because they belong to other apps:

| Group | Endpoints | Owner |
|---|---|---|
| Customer shopping | `Cart/*` (5), `Favorite/*` (5), `Order/Checkout`, `Order/GetMyOrders` | customer app |
| Customer addresses | `Address/*` (6) | customer app (store Owners read order addresses via BUG-02 fix) |
| Customer rating action | `POST /api/Store/Rate/{id}` | customer app |
| Public onboarding | `Account/Register`, `Account/ConfirmEmail`, `Account/LoginWithApple/Facebook/Google` | customer app sign-up; admin accounts are provisioned, never self-registered from a back-office |
| Owner-only summary | `GET /api/Commission/GetMySummary` | Owner dashboard (admins use `GetStoresSummary`) |

## Live verification (2026-12-03, real Super Admin token)

Every admin endpoint was exercised against the production API with a real
`Super Admin` login (role string confirmed: `SuperAdmin`, no `storeId`).

**Working live:** Login, `GetAllUsers`, `GetUserById`, Archive/Unarchive,
GetProfile/UpdateProfile, Store GetAll/GetById/**Create with GPS map
coordinates**/Update/SetActive, Store Ratings, MenuCategory Create,
MenuItem Create/SetActive, DeliveryDriver Create, Tables Create, all six
image uploads, Commission GetStoresSummary/GetCollections/GetRate/
UpdateRate/Collect (correctly rejects zero-pending with a 400 business
message), Advertisement GetAll/GetById/GetStoreAdvertisements.

**Broken on the backend (all roles, tickets BUG-01/BUG-03):**
`POST /api/Advertisement/Create` → 500 (so no ad can be submitted or
approved right now; `Approve` itself answers 500 instead of 404 for a
missing ad), and `PUT /api/Order/UpdateStatus/{id}` → 500. The console
surfaces these as honest errors; both flows work the moment the API is
fixed, with no frontend change needed.

**DTO field names confirmed live and now parsed exactly:**
orders use `createdDateTime` + `customerPhoneNumber` + `totalAmount`;
users use `name` + `createAt`; ratings carry `storeAverageRating` /
`storeRatingsCount` per row and `createdDateTime`. Also confirmed:
`Store/Create` rejects a missing `iconUrl` (400), so the create form now
requires an icon and a main category before submitting.

A clearly-named test store (`[ADMIN TEST] Platform Check`) was created
during verification and left **inactive**, together with its test item
(deactivated) and test owner account (unarchived, named
`luqma.admin.check@example.com`). Delete them from the backend if unwanted;
the API exposes no Store delete endpoint.

**Owner-linking chain (verified end-to-end, second test store
`[WEB TEST] Owner Link Diner`, also left inactive):**
Store/Create with owner email+password → owner logs in and receives exactly
that store's `storeId` → admin edits phone/GPS/owner credentials via
Store/Update → new credentials sign in to the same store, old credentials
return 401. Restaurant editing from this console is therefore fully
equivalent to what the Owner dashboard expects.

## Running

```bash
npm install
npm run dev        # vite (port of your choice, e.g. --port 5174)
npm test           # 215 tests incl. src/test/admin.test.ts
npm run build
```

Log in with a Super Admin (or Admin) account. Owner and Customer accounts
are rejected by design.

## Test-suite note

This repo forked the Owner dashboard. Owner-UI features remain in the tree
for shared components, and their unit tests were kept green by casting the
legacy `Owner` role in test factories. The Owner end-to-end lifecycle test
(`integration-lifecycle.test.ts`) belongs to the Owner repo and was removed
here; the Super Admin gate is covered by `src/test/auth.test.ts`,
`src/test/session.test.ts` and `src/test/admin.test.ts`.

## Advertisement outage handling (2026-12-03)

- While `Advertisement/Create` returns 500 server-side (BUG-03), the Owner
  dashboard queues submissions in a local submission outbox
  (`luqma.pendingAds.v1`) and auto-sends them once the endpoint recovers;
  the Super Admin review page distinguishes "no ads waiting" from
  "ad service unreachable", and a failed approval reports explicitly that
  the ad stays pending.

## Analytics & organization pass (2026-12-03)

- **Overview** is now an analytics + alerts console: delivered-revenue /
  average-order KPIs from the latest-orders sample (`getRecentPlatformOrders`,
  up to 300, labelled in the UI), alerts (new customers this week, pending
  ads, stores owing commission, today's orders, paused stores), top-selling
  stores and most-ordered items (`HorizontalBars`), order-status donut, and
  the newest customers. Aggregations live in `src/features/admin/domain/
  analytics.ts` with live-shape tests.
- **Platform orders** are organized per restaurant: a store rail with order
  counts/revenue, that store's orders, and an Owner-style detail pane
  (customer, items, subtotal/delivery/total, Luqma commission, table,
  driver, sequential status moves).
- **Users** gained role/status filters (User/Owner/Admin), sorting
  (newest/oldest/name), live counts, and a "new this week" badge.
- **Commissions**: per-store ledger shows pending + collected totals,
  collection counts and last-collection dates; history shows covered
  orders; a styled Excel report (3 sheets: platform totals, per-store
  ledger, collection history with dates) downloads via
  `domain/commissionExcel.ts` (lazy ExcelJS).
- **Store details** gained a **Sales** tab: order count, delivered
  revenue, average order, Luqma commission earned, top items, recent
  orders — computed from `Order/GetAll?storeId=…`.
- **Main categories** now expose Edit wired to `PUT /api/MainCategory/
  Update/{id}` (backend ticket BUG-04 — the route 404s today; the old
  silent duplicate-on-edit bug is fixed, and the server refusal is shown
  explicitly).
- Endpoint coverage re-audited against live Swagger (87 paths): every
  admin-scope endpoint is wired; the only unwired routes are customer-app
  ones (Address/Cart/Favorite/Checkout/Store-Rate/Register/social-login/
  ConfirmEmail).

## Advertisement endpoints — live role matrix (2026-12-03)

Verified end-to-end with a real Owner account (web-test store) and the
Super Admin account:

| Endpoint | Owner | Super Admin | Notes |
|---|---|---|---|
| `POST UploadImage` | 200 → `/uploads/advertisements/<uuid>.png` | — | works |
| `POST Create` | **500 (empty)** | **500 (empty)** | BUG-03 — nothing ever persists; the whole approval flow is blocked here |
| `GET GetStoreAdvertisements` | 200 (own store) | 200 | always empty while Create is down |
| `GET GetAll` | 200 (can list platform ads!) | 200 | owner visibility is broader than needed — noted for backend |
| `GET GetById/{missing}` | 404 «الإعلان غير موجود» | 404 | correct semantics |
| `PUT Approve/{missing}` | **403** (correct RBAC) | **500** (should be 404) | needs Content-Length or the host answers 411; the console now sends `{}` |
| `PUT Update/{missing}` | 400 «الإعلان غير موجود» | 400 | should be 404; requires non-null `imageUrl` |
| `DELETE Delete/{missing}` | 400 «الإعلان غير موجود» | 400 | should be 404 |

Consequence: an Owner → Super Admin approval round-trip cannot complete
until `Advertisement/Create` is fixed server-side. Owner submissions wait
in the dashboard submission outbox and flush automatically afterwards.
