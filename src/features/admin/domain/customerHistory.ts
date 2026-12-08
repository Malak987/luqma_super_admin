import type { PlatformOrder } from './admin';

function normalizePhone(value: string | null): string {
  return value?.replace(/\D/g, '') ?? '';
}

function customerKey(order: PlatformOrder): string | null {
  if (order.customerId?.trim()) return `id:${order.customerId.trim()}`;
  const phone = normalizePhone(order.customerPhone);
  if (phone.length >= 7) return `phone:${phone}`;
  // Do not use names as identity: common names can belong to different people.
  return null;
}

/** A returning customer must have a DIFFERENT earlier completed/delivered order. */
export function hasEarlierCompletedOrder(order: PlatformOrder, orders: PlatformOrder[]): boolean {
  const key = customerKey(order);
  if (!key) return false;
  const timestamp = order.createdAt ? Date.parse(order.createdAt) : NaN;

  return orders.some((candidate) => {
    if (candidate.id === order.id || candidate.status !== 'delivered' || customerKey(candidate) !== key) return false;
    const candidateTime = candidate.createdAt ? Date.parse(candidate.createdAt) : NaN;
    // With missing timestamps the fact of a separate completed order is still
    // enough; with timestamps, count only history preceding this order.
    return !Number.isFinite(timestamp) || !Number.isFinite(candidateTime) || candidateTime <= timestamp;
  });
}
