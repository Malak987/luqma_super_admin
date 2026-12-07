# Owner Orders implementation

Updated after fetching main at 9a4d43d on 2026-12-02. Driver assignment via
`UpdateStatus.deliveryDriverId`, the split-view order details (1:2 on desktop,
full page on small screens), the horizontal status timeline, and
`GET /api/Store/Ratings/{id}` integration were added on 2026-12-03.

## Sources

The supplied OWNER_API_ORDER_DELIVERY_TABLES_AR.md describes measured Order responses, enum values, Owner access and backend transition rules. The repository Swagger snapshot documents Account/GetUserById and Address/GetById. The latest read-only Swagger download attempt returned HTTP 403. No new Order JSON attachment accompanied this follow-up, so the previously supplied contract remains the response reference.

The historical orders-implementation-report.md contains claims that are not established by the code or current verification. In particular, isActive is not driver availability, there is no assignment implementation, and a frontend policy does not establish backend rejection of backward transitions. This report describes the implementation and observed limits.

## Implemented UI and workflow

- Responsive keyed order cards show reference, customer, relative time, total, type, current status and attention for Pending/Ready. Full date is available on the time tooltip and in details.
- Owner/store-scoped pagination uses the server pageNumber, totalPages and totalCount. createdDateTime maps to createdAt and sorts each received page newest-first. Global newest-first pagination requires a server ordering guarantee.
- Status/type filters use documented query parameters. Search and inclusive local calendar date filters operate on the loaded page, with an explicit UI label.
- Optional customer/address enrichment calls GET /api/Account/GetUserById/{userId} and GET /api/Address/GetById/{addressId}, using the existing authenticated client. Concurrent lookups are deduplicated within each list request. Returned IDs must match. Forbidden or malformed lookup responses leave order functionality available with unavailable fields, without using an alternate identity or GetAllUsers.
- Customer name/phone use validated returned name/userName and phoneNumber. Address text and coordinates use the fields documented by SaveAddressRequest when present in a matching address response. Response schemas and deployed Owner access still require backend confirmation.
- Silent refresh runs every 60 seconds while visible, aborts on unmount, preserves list/dialog DOM, ignores obsolete responses and retains data on transient failure. Opening an order or invoice tracks its originating query so that page can also be refreshed after navigation.
- There is no Order/GetById operation in the available contract. If a tracked order moves out of its original result page/filter, the last received snapshot is retained. Guaranteed freshness of arbitrary open orders requires an owner-scoped detail endpoint.
- The existing Cubit and API mutation path enforce forward-only Owner actions. Cancellation is available only while Pending. Terminal states cannot change. API response identity and returned status are checked.
- Table deactivation follows successful confirmation only, validates the table against the verified store, and skips existing inactive tables. The mutation lock spans both operations. No automatic table reactivation occurs.
- Bilingual details show available customer, address, product names, quantities, option IDs, addons, prices, fees, payment, notes and table data. No UUID is substituted for the customer name.
- Invoice and kitchen/delivery ticket are separate layouts. Invoice uses A4 with store/customer sections and financial columns. Ticket uses an 80 mm width, prominent quantities and preparation/delivery information.
- Separate invoice viewing, invoice printing and ticket printing controls are present. Printing uses an isolated iframe, waits for images and QR generation and excludes the dashboard.
- Valid finite latitude/longitude in geographic ranges produce a Google Maps search URL and a locally generated QR. Zero coordinates are valid values. Missing/invalid coordinates show an explicit message. No external QR service receives customer location.

## Backend gaps and proposed contracts

These are proposed additions or changes, not implemented API routes.

| Requirement | Existing evidence | Required backend change |
| --- | --- | --- |
| Owner party reads | Account/GetUserById and Address/GetById exist, without response schemas | Confirm scoped Owner authorization and publish customer/address response DTOs. Alternatively include only authorized customer/address fields directly on OrderDto. |
| Global sorting/date search | GetAll has pageNumber/pageSize/status/orderType | Guarantee createdDateTime descending before pagination, and document server date/search parameters if cross-page filtering is required. |
| Fresh open details | No documented Order/GetById | Add an owner-scoped detail read returning the complete current OrderDto, including authorization and response schema. |
| Driver assignment | **Resolved & verified live (2026-12-03):** the live Swagger `UpdateOrderStatusRequest` carries a nullable `deliveryDriverId`. Stronger than first assumed, the deployed backend **requires** it when accepting a delivery order: `PUT /api/Order/UpdateStatus/{id}` with `{status: 1}` alone returns HTTP 400 `يجب اختيار سائق التوصيل عند قبول طلب التوصيل`. Sending `{status: 1, deliveryDriverId}` succeeds and returns the full OrderDto including a nested `deliveryDriver {id, name, phoneNumber, motorcycleNumber}`; later transitions (2, 3, 4) succeed without resending it and keep the driver. Dashboard flow: pick one of the store's active drivers while Pending, accept+assign atomically, optionally re-assign at Ready with `{status: 3, deliveryDriverId}`. | Backend remains the authority for driver/store ownership and availability (the frontend never treats `isActive` as availability). |
| Customer address on orders | **Verified live (2026-12-03):** OrderDto carries only `addressId` — no address text or coordinates. `GET /api/Address/GetById/{addressId}` with an Owner token returns HTTP 404 (`العنوان غير موجود`) because the address is ownership-scoped to the customer, so the dashboard cannot display the exact delivery address or location QR today. `GET /api/Account/GetUserById/{userId}` does work for Owner and supplies customer name + phone. | Include a delivery-address snapshot on OrderDto (`title`, `district`, `city`, `details`, `latitude`, `longitude`) **or** authorize the store Owner to read the address attached to their own store's orders. Until then the UI shows the customer phone and an explicit note instead of a fabricated address. |
| Backward transitions | Supplied contract explicitly reports backend allows nonterminal jumps/backtracking | Update existing PUT /api/Order/UpdateStatus/{id}, body {status}, to reject backward transitions and cancellation after confirmation. Return current OrderDto on success and a documented conflict response on stale state. |
| Reservation consistency | Confirmation and Tables/SetActive are separate requests | Perform confirmation and table reservation atomically with idempotency/concurrency control. Publish an explicit completion/release policy. |
| Historical timeline | Only current status is returned | Supply actual transition history. Current timeline depicts inferred lifecycle position and labels that limitation. |
| Invoice completeness | Supplied OrderDto may omit item unit prices, option names, payment | Publish full financial line DTOs and payment metadata. Missing values remain explicitly unavailable. |

The frontend cannot guarantee cross-tab atomic table reservation or enforce policy against other clients. A failed table deactivation is reported for correction in Tables management, while confirmation remains successful.

## Verification

Typecheck, ESLint, Vitest and production build are run locally. Regression coverage includes enrichment and identity validation, forbidden reads, coordinate validation, local dates, sorting, stale responses, tracked orders, silent refresh, status restrictions and confirmation/table ordering.

A local Chromium harness prohibits all API writes and supplies synthetic read responses. It exercises StrictMode loading, enriched details, stable card/dialog identity during silent refresh, invoice display, print-frame content and QR image generation, plus Arabic RTL mobile layout. Physical printing and authenticated production behavior remain unverified.
