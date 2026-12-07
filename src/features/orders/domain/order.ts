import type { OrderStatus, OrderType } from './orderStatus';

/** One line of an order as shown in the table and the details drawer. */
export interface OrderLine {
  name: string;
  /** Menu item photo URL when the API provides one (cashier-friendly). */
  imageUrl?: string | null;
  /** Menu item id, used to look up the photo when the order omits it. */
  menuItemId?: string | null;
  nameAr?: string | null;
  nameEn?: string | null;
  quantity: number;
  unitPrice: number | null;
  addons?: { nameAr: string; nameEn: string; price: number }[];
  optionId?: string | null;
  optionNameAr?: string | null;
  optionNameEn?: string | null;
}

/** Delivery driver assigned to an order, as returned by the Order API. */
export interface AssignedDriver {
  id: string;
  name: string;
  phoneNumber: string | null;
  motorcycleNumber: string | null;
}

/**
 * Domain order entity. The API response schema is not published in Swagger,
 * so every field except `id`, `status`, and `total` is optional and the
 * mapper in `order.api.ts` degrades gracefully when a field is absent.
 */
export interface Order {
  id: string;
  orderNumber: string | null;
  storeId: string | null;
  customerName: string;
  customerPhone?: string | null;
  addressId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  storeNameAr?: string | null;
  storeNameEn?: string | null;
  storePhone?: string | null;
  storeAddress?: string | null;
  userId?: string | null;
  tableId?: string | null;
  tableName?: string | null;
  commissionAmount?: number | null;
  /** Platform (Luqma) commission percentage snapshot stored on the order. */
  commissionRate?: number | null;
  /** Whether Luqma has already collected this order's commission. */
  isCommissionCollected?: boolean | null;
  orderType: OrderType;
  status: OrderStatus;
  /** Driver assigned through UpdateStatus `deliveryDriverId`, when the API returns one. */
  deliveryDriverId?: string | null;
  deliveryDriver?: AssignedDriver | null;
  lines: OrderLine[];
  subtotal: number | null;
  deliveryFee: number | null;
  serviceFee: number | null;
  discount: number | null;
  total: number;
  /** ISO timestamp when the order was placed, when the API provides one. */
  createdAt: string | null;
  address: string | null;
  notes: string | null;
  paymentMethod: string | null;
}

export function orderItemsCount(order: Order): number {
  return order.lines.reduce((sum, line) => sum + line.quantity, 0);
}

/** Human-friendly order reference: the backend order number, else a short id. */
export function searchDisplayId(order: Order): string {
  if (order.orderNumber && order.orderNumber.trim() !== '') {
    return order.orderNumber.trim();
  }
  return `#${order.id.slice(0, 8)}`;
}

/** Whole minutes between the order creation time and `now` (never negative). */
export function orderMinutesAgo(order: Order, now = Date.now()): number | null {
  if (!order.createdAt) {
    return null;
  }
  const created = Date.parse(order.createdAt);
  if (!Number.isFinite(created)) {
    return null;
  }
  return Math.max(0, Math.round((now - created) / 60_000));
}

/** Client-side search across the loaded page (the API has no search param). */
export function orderMatchesSearch(order: Order, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) {
    return true;
  }
  const haystack = [
    order.id,
    order.orderNumber ?? '',
    order.customerName,
    order.customerPhone ?? '',
    order.deliveryDriver?.name ?? '',
    order.address ?? '',
    order.notes ?? '',
    ...order.lines.flatMap((line) => [line.name, line.nameAr ?? '', line.nameEn ?? '']),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

export function filterOrdersBySearch(orders: Order[], search: string): Order[] {
  if (!search.trim()) {
    return orders;
  }
  return orders.filter((order) => orderMatchesSearch(order, search));
}

/** Stable newest-first ordering within the server page. Undated orders remain last. */
export function sortOrdersNewestFirst(orders: Order[]): Order[] {
  const timestamp = (order: Order) => {
    const value = Date.parse(order.createdAt ?? '');
    return Number.isFinite(value) ? value : -Infinity;
  };
  return [...orders].sort((a, b) => timestamp(b) - timestamp(a));
}

export function orderMapsUrl(order: Order): string | null {
  const { latitude, longitude } = order;
  if (
    typeof latitude === 'number' && typeof longitude === 'number' &&
    Number.isFinite(latitude) && Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
  }
  // No coordinates: fall back to searching by the address text itself, so
  // the QR code is still generated whenever address details are available.
  const address = order.address?.trim();
  if (address && address.length >= 3 && !/^[0-9a-f-]{32,}$/i.test(address)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  }
  return null;
}

export function filterOrdersByDate(orders: Order[], from: string, to: string): Order[] {
  return orders.filter((order) => {
    if (!from && !to) return true;
    if (!order.createdAt) return false;
    const date = new Date(order.createdAt);
    if (!Number.isFinite(date.getTime())) return false;
    const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    return (!from || day >= from) && (!to || day <= to);
  });
}

export function orderLineName(line: OrderLine, locale: 'ar' | 'en'): string {
  return (locale === 'ar' ? line.nameAr || line.nameEn : line.nameEn || line.nameAr) || line.name;
}
