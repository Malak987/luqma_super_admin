# Customer Order endpoints — contract for the customer app team

These two endpoints belong to the **customer** experience. They are
intentionally **not** used by the Owner dashboard (the Owner works only with
`GET /api/Order/GetAll?storeId={own restaurant}` and
`PUT /api/Order/UpdateStatus/{id}`), and they are documented here from the
live Swagger (`https://luqma-api.runasp.net/swagger/v1/swagger.json`,
fetched 2026-12-03) so the customer-app team can implement against them.

## POST /api/Order/Checkout — create an order (customer)

Creates an order from the signed-in customer's current cart.

Request body — `CreateOrderRequest` (`additionalProperties: false`):

```json
{
  "orderType": 2,
  "addressId": "11111111-1111-4111-8111-111111111111",
  "tableId": null,
  "notes": "No onions, please"
}
```

| Field       | Type         | Notes                                                                 |
| ----------- | ------------ | --------------------------------------------------------------------- |
| `orderType` | `OrderType`  | Integer enum: `0` = Pickup, `1` = Dine-in, `2` = Delivery.            |
| `addressId` | uuid \| null | Required for delivery orders; must belong to the signed-in customer.  |
| `tableId`   | uuid \| null | Used for dine-in orders.                                              |
| `notes`     | string\|null | Free-text customer notes.                                             |

Rules the backend is expected to enforce (verify before relying on them):
the cart belongs to the token's customer, `addressId`/`tableId` ownership,
store availability, and price/total calculation server-side. The response
schema is not published in Swagger; the customer app must treat the returned
order payload defensively (the dashboard's `mapOrder` in
`src/features/orders/api/order.api.ts` is a reference for the observed
OrderDto field aliases, e.g. `totalAmount`, `subTotal`, `createdDateTime`,
`items[]`).

## GET /api/Order/GetMyOrders — the signed-in customer's orders

Returns only the orders of the customer identified by the access token —
never another customer's orders and never a whole restaurant's orders.

Query parameters:

| Parameter    | Type        | Notes                                             |
| ------------ | ----------- | ------------------------------------------------- |
| `pageNumber` | int (def. 1)|                                                   |
| `pageSize`   | int (def. 10)|                                                  |
| `status`     | `OrderStatus` \| null | Integer enum, see below.               |

`OrderStatus` integer enum (shared with `UpdateStatus`):
`0` Pending, `1` Confirmed, `2` Preparing, `3` Ready, `4` OnTheWay,
`5` Delivered, `6` Cancelled.

The dashboard's data layer keeps a typed builder for this endpoint
(`buildMyOrdersQuery` in `src/features/orders/api/order.api.ts`) purely for
contract completeness; no Owner screen calls it.

## Role boundary (security)

- `User` role → Checkout + GetMyOrders (own orders only).
- `Owner` role → GetAll scoped to the Owner's own `storeId` (taken from the
  Login response, never typed by the user) + UpdateStatus on that store's
  orders only.
- Cross-restaurant visibility is a Super Admin capability and must never be
  exposed to Owner accounts, in either the API or any frontend.
