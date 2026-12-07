/** Order enum values verified by the supplied Owner API contract (2026-12-02). */

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled';

export type OrderType = 'delivery' | 'pickup' | 'dine_in';

export const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'on_the_way',
  'delivered',
  'cancelled',
] as const;

export const ORDER_TYPES: readonly OrderType[] = ['delivery', 'pickup', 'dine_in'] as const;

/** Forward lifecycle used for the timeline and the "advance" action. */
export const ORDER_STATUS_FLOW: readonly OrderStatus[] = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'on_the_way',
  'delivered',
] as const;

const STATUS_TO_INT: Record<OrderStatus, number> = {
  pending: 0,
  confirmed: 1,
  preparing: 2,
  ready: 3,
  on_the_way: 4,
  delivered: 5,
  cancelled: 6,
};

const INT_TO_STATUS: Record<number, OrderStatus> = {
  0: 'pending',
  1: 'confirmed',
  2: 'preparing',
  3: 'ready',
  4: 'on_the_way',
  5: 'delivered',
  6: 'cancelled',
};

const TYPE_TO_INT: Record<OrderType, number> = {
  pickup: 0,
  dine_in: 1,
  delivery: 2,
};

const INT_TO_TYPE: Record<number, OrderType> = {
  0: 'pickup',
  1: 'dine_in',
  2: 'delivery',
};

const STATUS_NAME_TO_STATUS: Record<string, OrderStatus> = {
  pending: 'pending',
  confirmed: 'confirmed',
  accepted: 'confirmed',
  preparing: 'preparing',
  ready: 'ready',
  ontheway: 'on_the_way',
  on_the_way: 'on_the_way',
  outfordelivery: 'on_the_way',
  delivered: 'delivered',
  completed: 'delivered',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  rejected: 'cancelled',
};

const TYPE_NAME_TO_TYPE: Record<string, OrderType> = {
  delivery: 'delivery',
  pickup: 'pickup',
  takeaway: 'pickup',
  take_away: 'pickup',
  dinein: 'dine_in',
  dine_in: 'dine_in',
  dine: 'dine_in',
  table: 'dine_in',
};

export function orderStatusToInt(status: OrderStatus): number {
  return STATUS_TO_INT[status];
}

export function orderTypeToInt(type: OrderType): number {
  return TYPE_TO_INT[type];
}

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && ORDER_STATUSES.includes(value as OrderStatus);
}

export function isOrderType(value: unknown): value is OrderType {
  return typeof value === 'string' && ORDER_TYPES.includes(value as OrderType);
}

/** Parses an API status (integer enum or member name) into the domain status. */
export function parseOrderStatus(value: unknown): OrderStatus | null {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return INT_TO_STATUS[value] ?? null;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase().replace(/[\s-]/g, '');
    if (isOrderStatus(value.trim().toLowerCase())) {
      return value.trim().toLowerCase() as OrderStatus;
    }
    return STATUS_NAME_TO_STATUS[normalized] ?? null;
  }
  return null;
}

/** Parses an API order type (integer enum or member name) into the domain type. */
export function parseOrderType(value: unknown): OrderType | null {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return INT_TO_TYPE[value] ?? null;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase().replace(/[\s-]/g, '');
    if (isOrderType(value.trim().toLowerCase())) {
      return value.trim().toLowerCase() as OrderType;
    }
    return TYPE_NAME_TO_TYPE[normalized] ?? null;
  }
  return null;
}

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === 'delivered' || status === 'cancelled';
}

/** Whether the Owner can still move this order to another status. */
export function canUpdateOrderStatus(status: OrderStatus): boolean {
  return !isTerminalOrderStatus(status);
}

/**
 * The next forward status for the "advance" action, or null when the order
 * is already delivered/cancelled. Pickup and dine-in orders skip the
 * on-the-way step (ready → delivered).
 */
export function getNextOrderStatus(status: OrderStatus, orderType: OrderType): OrderStatus | null {
  const flow =
    orderType === 'delivery'
      ? ORDER_STATUS_FLOW
      : ORDER_STATUS_FLOW.filter((step) => step !== 'on_the_way');
  const index = flow.indexOf(status);
  if (index === -1 || index >= flow.length - 1) {
    return null;
  }
  return flow[index + 1];
}

/** Timeline progress (1-based count of completed steps) for the drawer. */
export function getOrderTimelineProgress(status: OrderStatus, orderType: OrderType): number {
  if (status === 'cancelled') {
    return 2;
  }
  const flow =
    orderType === 'delivery'
      ? ORDER_STATUS_FLOW
      : ORDER_STATUS_FLOW.filter((step) => step !== 'on_the_way');
  const index = flow.indexOf(status);
  return index === -1 ? 1 : index + 1;
}

/**
 * Sample-data adapter: maps the legacy mock order statuses
 * (`src/data/types.ts`) onto the domain statuses so preview screens
 * (Overview, Reports) keep rendering with the unified status metadata.
 */
export function adaptMockOrderStatus(value: string): OrderStatus {
  switch (value) {
    case 'preparing':
      return 'preparing';
    case 'on_the_way':
      return 'on_the_way';
    case 'delivered':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
    case 'pending':
    default:
      return 'pending';
  }
}

/**
 * A delivery driver may only be assigned while a delivery order is Ready
 * (OrderStatus 3). The assignment reuses PUT /api/Order/UpdateStatus/{id}
 * with the current status plus `deliveryDriverId`, so assigning a driver
 * never moves or loses the order status.
 */
export function canAssignDeliveryDriver(status: OrderStatus, type: OrderType): boolean {
  return type === 'delivery' && status === 'ready';
}

export function allowedOwnerStatuses(status: OrderStatus, type: OrderType): OrderStatus[] {
  if (isTerminalOrderStatus(status)) return [];
  const allowed: OrderStatus[] = [];
  // Sequential lifecycle only: the Owner moves an order exactly one step
  // forward at a time (pending → confirmed → preparing → ready → …).
  // Jumping straight to Ready/Delivered is not allowed. The full saved
  // lifecycle lives in docs/api/order-status-flow.md.
  const next = getNextOrderStatus(status, type);
  if (next) allowed.push(next);
  // The Owner may cancel (status 6) at any point before the order goes
  // out for delivery; once dispatched or delivered it can no longer be
  // cancelled from the dashboard.
  if (status !== 'on_the_way') allowed.push('cancelled');
  return allowed;
}
