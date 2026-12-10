import { apiRequest } from '../../../lib/api/client';
import { isApiEnvelope } from '../../../lib/api/envelope';
import { ApiError } from '../../../lib/api/errors';
import { sameUuid } from '../../../lib/uuid';
import {
  isUuid,
  requireOwnerStoreScope,
  type OwnerStoreScope,
} from '../../store/domain/ownership';
import type { Order, OrderLine } from '../domain/order';
import {
  orderStatusToInt,
  orderTypeToInt,
  parseOrderStatus,
  parseOrderType,
  type OrderStatus,
} from '../domain/orderStatus';
import type {
  OrdersPageResult,
  OrdersQuery,
  OrdersResponse,
  UpdateOrderStatusRequest,
} from './order.types';

export const ORDERS_PAGE_SIZE = 10;

function invalidOrderRequest(message = 'Order request is invalid.'): ApiError {
  return new ApiError('invalid-request', message);
}

function invalidOrderResponse(message = 'Order response is invalid.'): ApiError {
  return new ApiError('invalid-response', message);
}

function requireOrderId(value: unknown): string {
  if (!isUuid(value)) {
    throw invalidOrderRequest('Order ID must be a valid UUID.');
  }
  return value.trim();
}

function requirePageNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw invalidOrderRequest('Page number must be a positive integer.');
  }
  return value;
}

function requirePageSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100) {
    throw invalidOrderRequest('Page size must be an integer between 1 and 100.');
  }
  return value;
}

/**
 * Serializes the `PUT /api/Order/UpdateStatus/{id}` body from the verified
 * `UpdateOrderStatusRequest` schema: `{ status: <OrderStatus int>,
 * deliveryDriverId?: <uuid> }`. The status integer always comes from the
 * OrderStatus enum mapping (Ready = 3) — it is never hard-coded. When a
 * driver is assigned to a Ready order, the caller passes the order's current
 * status so the assignment preserves it. A caller may send `null` explicitly
 * while advancing statuses before dispatch; `undefined` omits the property.
 */
export function serializeUpdateOrderStatusRequest(
  status: OrderStatus,
  deliveryDriverId?: string | null,
): UpdateOrderStatusRequest {
  if (typeof status !== 'string' || parseOrderStatus(status) === null) {
    throw invalidOrderRequest('Order status is invalid.');
  }
  if (deliveryDriverId === undefined) {
    return { status: orderStatusToInt(status) };
  }
  if (deliveryDriverId === null) {
    return { status: orderStatusToInt(status), deliveryDriverId: null };
  }
  if (!isUuid(deliveryDriverId)) {
    throw invalidOrderRequest('Delivery driver ID must be a valid UUID.');
  }
  return { status: orderStatusToInt(status), deliveryDriverId: deliveryDriverId.trim() };
}

/** Builds the `GET /api/Order/GetAll` query string from the trusted scope. */
export function buildOrdersQuery(
  scope: OwnerStoreScope | null | undefined,
  query: OrdersQuery,
): string {
  const verifiedScope = requireOwnerStoreScope(scope);
  const params = new URLSearchParams({
    storeId: verifiedScope.storeId,
    pageNumber: String(requirePageNumber(query.pageNumber)),
    pageSize: String(requirePageSize(query.pageSize)),
  });
  if (query.status !== undefined) {
    params.set('status', String(orderStatusToInt(query.status)));
  }
  if (query.orderType !== undefined) {
    params.set('orderType', String(orderTypeToInt(query.orderType)));
  }
  return params.toString();
}

/** Builds the `GET /api/Order/GetMyOrders` query string (customer endpoint). */
export function buildMyOrdersQuery(query: OrdersQuery): string {
  const params = new URLSearchParams({
    pageNumber: String(requirePageNumber(query.pageNumber)),
    pageSize: String(requirePageSize(query.pageSize)),
  });
  if (query.status !== undefined) {
    params.set('status', String(orderStatusToInt(query.status)));
  }
  return params.toString();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return null;
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Parses the assigned delivery driver from an order payload. Accepts the
 * nested driver object (`deliveryDriver` / `driver` / `assignedDriver`) as
 * well as flat `deliveryDriverId` + name/phone fields, because Swagger
 * publishes no Order response schema. Returns null when the API does not
 * report an assigned driver — the UI must never invent one.
 */
export function parseAssignedDriver(record: Record<string, unknown>): {
  deliveryDriverId: string | null;
  deliveryDriver: import('../domain/order').AssignedDriver | null;
} {
  const nested =
    asRecord(record.deliveryDriver) ?? asRecord(record.driver) ?? asRecord(record.assignedDriver);
  const nestedId = nested ? nested.id ?? nested.driverId : undefined;
  const flatId = record.deliveryDriverId ?? record.driverId ?? record.assignedDriverId;
  const idCandidate = isUuid(nestedId) ? nestedId : isUuid(flatId) ? flatId : null;
  if (!idCandidate) {
    return { deliveryDriverId: null, deliveryDriver: null };
  }
  const id = idCandidate.trim();
  const name =
    (nested && firstString(nested, ['name', 'driverName', 'fullName'])) ??
    firstString(record, ['deliveryDriverName', 'driverName', 'assignedDriverName']) ??
    '';
  return {
    deliveryDriverId: id,
    deliveryDriver: {
      id,
      name,
      phoneNumber:
        (nested && firstString(nested, ['phoneNumber', 'phone'])) ??
        firstString(record, ['deliveryDriverPhone', 'driverPhoneNumber', 'driverPhone']),
      motorcycleNumber:
        (nested && firstString(nested, ['motorcycleNumber', 'motorcycle', 'plateNumber'])) ??
        firstString(record, ['deliveryDriverMotorcycleNumber', 'driverMotorcycleNumber']),
    },
  };
}

function parseCoordinate(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    return null;
  }
  return value;
}

function parseCustomerName(record: Record<string, unknown>): string {
  const direct = firstString(record, [
    'customerName',
    'customerUserName',
    'userName',
    'customer',
    'name',
  ]);
  if (direct) {
    return direct;
  }
  const customer = asRecord(record.customer);
  if (customer) {
    return (
      firstString(customer, ['name', 'nameEn', 'nameAr', 'fullName', 'userName']) ?? ''
    );
  }
  return '';
}

function parseOrderLines(record: Record<string, unknown>): OrderLine[] {
  const rawLines =
    record.items ?? record.orderItems ?? record.lines ?? record.details ?? record.orderDetails;
  if (!Array.isArray(rawLines)) {
    return [];
  }
  const lines: OrderLine[] = [];
  for (const raw of rawLines) {
    const line = asRecord(raw);
    if (!line) {
      continue;
    }
    const name =
      firstString(line, ['name', 'nameEn', 'nameAr', 'menuItemName', 'itemName']) ?? '';
    const quantity = firstNumber(line, ['quantity', 'qty']) ?? 1;
    const unitPrice = firstNumber(line, ['unitPrice', 'price']);
    lines.push({
      imageUrl: firstString(line, ['imageUrl', 'image', 'imagePath', 'menuItemImageUrl']),
      menuItemId: isUuid(line.menuItemId) ? line.menuItemId.trim() : null,
      name,
      nameAr: firstString(line, ['nameAr']),
      nameEn: firstString(line, ['nameEn']),
      quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : 1,
      unitPrice: unitPrice !== null && unitPrice >= 0 ? unitPrice : null,
      optionId: firstString(line, ['menuItemOptionId']),
      optionNameAr: firstString(line, ['optionNameAr', 'menuItemOptionNameAr']),
      optionNameEn: firstString(line, ['optionNameEn', 'menuItemOptionNameEn']),
      addons: Array.isArray(line.addons) ? line.addons.flatMap((rawAddon) => {
        const addon = asRecord(rawAddon);
        const price = addon && firstNumber(addon, ['price']);
        return addon && price !== null ? [{
          nameAr: firstString(addon, ['nameAr']) ?? '',
          nameEn: firstString(addon, ['nameEn']) ?? '',
          price,
        }] : [];
      }) : [],
    });
  }
  return lines;
}

/**
 * Extracts a human-readable delivery address from an order payload, whether
 * the API sends it as a plain string or as a nested address object
 * (`address` / `deliveryAddress` with title/district/city/details).
 */
function parseAddressText(record: Record<string, unknown>): string | null {
  const direct = firstString(record, ['addressText', 'addressTitle', 'fullAddress']);
  if (direct) {
    return direct;
  }
  for (const key of ['address', 'deliveryAddress']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
    const nested = asRecord(value);
    if (nested) {
      const joined = ['title', 'details', 'district', 'city']
        .map((part) => (typeof nested[part] === 'string' ? nested[part].trim() : ''))
        .filter(Boolean)
        .join(', ');
      if (joined) {
        return joined;
      }
    }
  }
  return null;
}

function parseCreatedAt(record: Record<string, unknown>): string | null {
  const raw = firstString(record, [
    'createdAt',
    'createdDateTime',
    'created',
    'orderDate',
    'placedAt',
    'date',
  ]);
  if (!raw || !Number.isFinite(Date.parse(raw))) {
    return null;
  }
  return new Date(Date.parse(raw)).toISOString();
}

/**
 * Maps one raw order item to the domain entity. Only `id`, `status`, and
 * `total` are required; every other field degrades to a safe default
 * because Swagger publishes no order response schema.
 */
export function mapOrder(value: unknown, scope?: OwnerStoreScope | null): Order {
  const record = asRecord(value);
  if (!record) {
    throw invalidOrderResponse('Order entry is malformed.');
  }

  const id = record.id ?? record.orderId;
  if (!isUuid(id)) {
    throw invalidOrderResponse('Order entry is missing a valid ID.');
  }

  if (scope) {
    const verifiedScope = requireOwnerStoreScope(scope);
    const rawStoreId = record.storeId;
    if (rawStoreId !== undefined && rawStoreId !== null) {
      if (!isUuid(rawStoreId) || !sameUuid(rawStoreId, verifiedScope.storeId)) {
        throw new ApiError('ownership-unverified', 'The order belongs to another restaurant.');
      }
    }
  }

  const status = parseOrderStatus(record.status);
  if (!status) {
    throw invalidOrderResponse('Order entry has an unknown status.');
  }

  const orderType = parseOrderType(record.orderType);
  if (!orderType) throw invalidOrderResponse('Unknown order type.');
  const subtotal = firstNumber(record, ['subtotal', 'subTotal', 'itemsTotal']);
  const total = firstNumber(record, ['total', 'grandTotal', 'totalAmount', 'amount', 'totalPrice']) ?? subtotal ?? 0;

  const assigned = parseAssignedDriver(record);
  const customer = asRecord(record.customer);
  const nestedAddress = asRecord(record.address) ?? asRecord(record.deliveryAddress);

  return {
    id: id.trim(),
    orderNumber: firstString(record, ['orderNumber', 'orderNo', 'number']),
    storeId: isUuid(record.storeId) ? record.storeId.trim() : null,
    customerName: parseCustomerName(record),
    customerPhone:
      firstString(record, ['customerPhone', 'customerPhoneNumber', 'phoneNumber', 'phone']) ??
      (customer ? firstString(customer, ['phoneNumber', 'phone']) : null),
    latitude: parseCoordinate(
      record.latitude ?? record.lat ?? nestedAddress?.latitude ?? nestedAddress?.lat,
      -90,
      90,
    ),
    longitude: parseCoordinate(
      record.longitude ?? record.lng ?? record.lon ?? nestedAddress?.longitude ?? nestedAddress?.lng,
      -180,
      180,
    ),
    deliveryDriverId: assigned.deliveryDriverId,
    deliveryDriver: assigned.deliveryDriver,
    addressId: isUuid(record.addressId) ? record.addressId : null,
    storeNameAr: firstString(record, ['storeNameAr']),
    storeNameEn: firstString(record, ['storeNameEn']),
    userId: firstString(record, ['userId']),
    tableId: isUuid(record.tableId) ? record.tableId : null,
    tableName: firstString(record, ['tableName']),
    commissionAmount: firstNumber(record, ['commissionAmount']),
    commissionRate: firstNumber(record, ['commissionRate', 'commissionPercentage']),
    isCommissionCollected:
      typeof record.isCommissionCollected === 'boolean' ? record.isCommissionCollected : null,
    orderType,
    status,
    lines: parseOrderLines(record),
    subtotal,
    deliveryFee: firstNumber(record, ['deliveryFee']),
    serviceFee: firstNumber(record, ['serviceFee']),
    discount: firstNumber(record, ['discount']),
    total,
    createdAt: parseCreatedAt(record),
    address: parseAddressText(record),
    notes: firstString(record, ['notes', 'note', 'customerNotes']),
    paymentMethod: firstString(record, ['paymentMethod', 'paymentType', 'payment']),
  };
}

function parseOrdersPage(
  response: unknown,
  query: OrdersQuery,
  scope?: OwnerStoreScope | null,
): OrdersPageResult {
  if (!isApiEnvelope(response)) {
    throw invalidOrderResponse('Orders GetAll returned an invalid envelope.');
  }
  if (!response.isSucceeded) {
    throw new ApiError('business', 'Orders GetAll request failed.');
  }

  const data = response.data;
  let rawItems: unknown[] | null = null;
  let totalCount: number | null = null;
  let totalPages: number | null = null;
  let pageNumber: number | null = null;
  let hasNextPage: boolean | null = null;
  let hasPreviousPage: boolean | null = null;

  if (Array.isArray(data)) {
    rawItems = data;
  } else {
    const record = asRecord(data);
    if (record) {
      const nested = record.items ?? record.orders ?? record.data;
      if (Array.isArray(nested)) {
        rawItems = nested;
      }
      totalCount = firstNumber(record, ['totalCount', 'total', 'count']);
      totalPages = firstNumber(record, ['totalPages', 'pages']);
      pageNumber = firstNumber(record, ['pageNumber', 'page']);
      if (typeof record.hasNextPage === 'boolean') {
        hasNextPage = record.hasNextPage;
      }
      if (typeof record.hasPreviousPage === 'boolean') {
        hasPreviousPage = record.hasPreviousPage;
      }
    }
  }

  if (!rawItems) {
    throw invalidOrderResponse('Orders GetAll data is not a list.');
  }

  const orders = rawItems.map((item) => mapOrder(item, scope));
  const resolvedTotalCount = totalCount ?? orders.length;
  const resolvedTotalPages =
    totalPages ?? Math.max(1, Math.ceil(resolvedTotalCount / query.pageSize));
  const resolvedPageNumber = pageNumber ?? query.pageNumber;

  return {
    orders,
    pageNumber: resolvedPageNumber,
    pageSize: query.pageSize,
    totalCount: resolvedTotalCount,
    totalPages: resolvedTotalPages,
    hasNextPage: hasNextPage ?? resolvedPageNumber < resolvedTotalPages,
    hasPreviousPage: hasPreviousPage ?? resolvedPageNumber > 1,
  };
}

/**
 * GET /api/Order/GetAll?storeId={storeId}&status=&orderType=&pageNumber=&pageSize=
 * Owner-facing and strictly scoped to the authenticated Owner's restaurant.
 */
export async function getOrders(
  scope: OwnerStoreScope | null | undefined,
  query: OrdersQuery,
  signal?: AbortSignal,
  options?: { enrich?: boolean },
): Promise<OrdersPageResult> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const response = await apiRequest<OrdersResponse>(
    `/api/Order/GetAll?${buildOrdersQuery(verifiedScope, query)}`,
    { signal },
  );
  const page = parseOrdersPage(response, query, verifiedScope);
  if (options?.enrich === false) {
    return page;
  }
  const lookups = new Map<string, Promise<Record<string, unknown> | null>>();
  page.orders = await Promise.all(page.orders.map((order) => enrichOrder(order, lookups, signal)));
  return page;
}

/**
 * GET /api/Order/GetMyOrders?pageNumber=&pageSize=&status=
 * Customer-facing endpoint (orders of the signed-in customer). Kept in the
 * data layer for completeness; the Owner dashboard uses `getOrders`.
 */
export async function getMyOrders(
  query: OrdersQuery,
  signal?: AbortSignal,
): Promise<OrdersPageResult> {
  const response = await apiRequest<OrdersResponse>(
    `/api/Order/GetMyOrders?${buildMyOrdersQuery(query)}`,
    { signal },
  );
  return parseOrdersPage(response, query, null);
}

/**
 * PUT /api/Order/UpdateStatus/{id} with `{ status }`. When the order already
 * has an assigned driver, its `deliveryDriverId` is sent again so a status
 * advance (e.g. Ready → OnTheWay) can never silently drop the assignment.
 */
export async function updateOrderStatus(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  status: OrderStatus,
  signal?: AbortSignal,
  deliveryDriverId?: string | null,
): Promise<Order> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const verifiedId = requireOrderId(id);
  const response = await apiRequest<unknown>(`/api/Order/UpdateStatus/${verifiedId}`, {
    method: 'PUT', body: serializeUpdateOrderStatusRequest(status, deliveryDriverId), signal,
  });
  if (!isApiEnvelope(response) || !response.isSucceeded) {
    throw new ApiError('business', 'Order status update failed.');
  }
  const updated = mapOrder(response.data, verifiedScope);
  if (updated.status !== status || !sameUuid(updated.id, verifiedId)) throw invalidOrderResponse('Order identity changed.');
  return enrichOrder(updated, new Map(), signal);
}

/**
 * Assigns one of the restaurant's own delivery drivers to a Ready delivery
 * order through the same verified endpoint: PUT /api/Order/UpdateStatus/{id}
 * with `{ status: <current status int — Ready = 3>, deliveryDriverId }`.
 * Sending the current status preserves the order status; the backend remains
 * the authority for driver/store ownership, driver availability, and the
 * Ready-state rule, and its confirmed response is what gets displayed.
 */
export async function assignOrderDriver(
  scope: OwnerStoreScope | null | undefined,
  id: string,
  currentStatus: OrderStatus,
  deliveryDriverId: string,
  signal?: AbortSignal,
): Promise<Order> {
  const verifiedScope = requireOwnerStoreScope(scope);
  const verifiedId = requireOrderId(id);
  if (currentStatus !== 'ready') {
    throw invalidOrderRequest('A delivery driver can only be assigned to a Ready order.');
  }
  const body = serializeUpdateOrderStatusRequest(currentStatus, deliveryDriverId);
  const response = await apiRequest<unknown>(`/api/Order/UpdateStatus/${verifiedId}`, {
    method: 'PUT', body, signal,
  });
  if (!isApiEnvelope(response) || !response.isSucceeded) {
    throw new ApiError('business', 'Delivery driver assignment failed.');
  }
  const updated = mapOrder(response.data, verifiedScope);
  if (!sameUuid(updated.id, verifiedId)) throw invalidOrderResponse('Order identity changed.');
  if (updated.status !== currentStatus) {
    throw invalidOrderResponse('Driver assignment changed the order status unexpectedly.');
  }
  if (updated.deliveryDriverId && !sameUuid(updated.deliveryDriverId, body.deliveryDriverId!)) {
    throw invalidOrderResponse('The API assigned a different driver than the one selected.');
  }
  return enrichOrder(updated, new Map(), signal);
}

/** Optional display enrichment through documented read endpoints. Failures never broaden access. */
async function lookupOrderParty(
  path: string,
  id: string,
  lookups: Map<string, Promise<Record<string, unknown> | null>>,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  if (!isUuid(id)) return null;
  const key = path + id;
  if (!lookups.has(key)) {
    lookups.set(key, apiRequest<unknown>(key, { signal }).then((response) => {
      if (!isApiEnvelope(response) || !response.isSucceeded) return null;
      const record = asRecord(response.data);
      return record && isUuid(record.id) && sameUuid(record.id, id) ? record : null;
    }).catch(() => null));
  }
  return lookups.get(key)!;
}

async function enrichOrder(
  order: Order,
  lookups: Map<string, Promise<Record<string, unknown> | null>>,
  signal?: AbortSignal,
): Promise<Order> {
  const [user, address] = await Promise.all([
    order.userId ? lookupOrderParty('/api/Account/GetUserById/', order.userId, lookups, signal) : null,
    order.addressId ? lookupOrderParty('/api/Address/GetById/', order.addressId, lookups, signal) : null,
  ]);
  return {
    ...order,
    customerName: order.customerName || (user ? firstString(user, ['name', 'userName']) ?? '' : ''),
    customerPhone: order.customerPhone ?? (user ? firstString(user, ['phoneNumber']) : null),
    address: order.address || (address ? ['title', 'details', 'district', 'city']
      .map((key) => typeof address[key] === 'string' ? address[key].trim() : '')
      .filter(Boolean).join(', ') || null : null),
    latitude: order.latitude ?? (address && typeof address.latitude === 'number' ? address.latitude : null),
    longitude: order.longitude ?? (address && typeof address.longitude === 'number' ? address.longitude : null),
  };
}

/** Fetches every order page of the Owner's restaurant (no party enrichment). */
export async function getAllOrders(
  scope: OwnerStoreScope | null | undefined,
  signal?: AbortSignal,
): Promise<Order[]> {
  const firstPage = await getOrders(
    scope,
    { pageNumber: 1, pageSize: 100 },
    signal,
    { enrich: false },
  );
  const totalPages = Math.min(firstPage.totalPages, 50);
  if (totalPages <= 1) return [...firstPage.orders];

  // Fetch the remaining pages in parallel instead of one request after the
  // other — with many orders this turns N sequential round-trips into one
  // extra round-trip, while page order is preserved.
  const rest = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, index) =>
      getOrders(
        scope,
        { pageNumber: index + 2, pageSize: 100 },
        signal,
        { enrich: false },
      ),
    ),
  );
  return [firstPage, ...rest].flatMap((page) => page.orders);
}
