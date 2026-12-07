import type { ApiEnvelope } from '../../../lib/api/envelope';
import type { OrderStatus, OrderType } from '../domain/orderStatus';

/** Query for `GET /api/Order/GetAll` (Owner, store-scoped) and `GetMyOrders`. */
export interface OrdersQuery {
  status?: OrderStatus;
  orderType?: OrderType;
  pageNumber: number;
  pageSize: number;
}

/** Normalized paginated result returned by the orders repository. */
export interface OrdersPageResult {
  orders: import('../domain/order').Order[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

/** Raw paginated shape (`PaginatedList<T>` on the backend). */
export interface PaginatedOrdersData {
  items?: unknown[];
  orders?: unknown[];
  data?: unknown[];
  pageNumber?: unknown;
  totalPages?: unknown;
  totalCount?: unknown;
  hasNextPage?: unknown;
  hasPreviousPage?: unknown;
}

export type OrdersResponse = ApiEnvelope<PaginatedOrdersData | unknown[] | null>;

/**
 * Verified UpdateStatus request schema `UpdateOrderStatusRequest`
 * (live Swagger, 2026-12-03): `status` is the `OrderStatus` integer enum
 * (Pending=0, Confirmed=1, Preparing=2, Ready=3, OnTheWay=4, Delivered=5,
 * Cancelled=6) and `deliveryDriverId` is a nullable UUID used to assign one
 * of the restaurant's own delivery drivers in the same request. When the
 * driver is assigned while the order stays Ready, `status` must carry the
 * current Ready value (3) so the order status is preserved — never a
 * hard-coded 0.
 */
export interface UpdateOrderStatusRequest {
  status: number;
  deliveryDriverId?: string | null;
}
