import { describe, expect, it } from 'vitest';
import type { PlatformOrder } from '../features/admin/domain/admin';
import { hasEarlierCompletedOrder } from '../features/admin/domain/customerHistory';

function order(overrides: Partial<PlatformOrder> = {}): PlatformOrder {
  return {
    id: 'current', storeId: 'store-1', storeNameAr: null, storeNameEn: 'Cafe',
    customerName: 'Nour', customerPhone: '+20 100 123 4567', customerId: 'user-1',
    status: 'pending', orderType: 'delivery', total: 100, subtotal: 100,
    deliveryFee: 0, serviceFee: 0, discount: 0, commissionAmount: 0,
    itemsCount: 1, lines: [], tableName: null, driverName: null, notes: null,
    createdAt: '2026-12-07T12:00:00.000Z', deliveryDriverId: null,
    ...overrides,
  };
}

describe('hasEarlierCompletedOrder', () => {
  it('marks a customer returning after an earlier delivered order for the same account', () => {
    const current = order();
    const previous = order({ id: 'previous', status: 'delivered', createdAt: '2026-12-06T12:00:00.000Z' });
    expect(hasEarlierCompletedOrder(current, [current, previous])).toBe(true);
  });

  it('does not classify from an uncompleted or later order', () => {
    const current = order();
    expect(hasEarlierCompletedOrder(current, [current, order({ id: 'open', status: 'pending' })])).toBe(false);
    expect(hasEarlierCompletedOrder(current, [current, order({ id: 'future', status: 'delivered', createdAt: '2026-12-08T12:00:00.000Z' })])).toBe(false);
  });

  it('matches phone when user id is unavailable and does not count this order itself', () => {
    const current = order({ customerId: null });
    const sameCustomer = order({ id: 'past', customerId: null, status: 'delivered', createdAt: '2026-12-06T12:00:00.000Z' });
    const different = order({ id: 'other', customerId: null, customerPhone: '01009998877', status: 'delivered' });
    expect(hasEarlierCompletedOrder(current, [current, sameCustomer])).toBe(true);
    expect(hasEarlierCompletedOrder(current, [current, different])).toBe(false);
    expect(hasEarlierCompletedOrder(current, [current])).toBe(false);
  });

  it('does not guess customer identity from a name alone', () => {
    const current = order({ customerId: null, customerPhone: null });
    const previous = order({ id: 'past', customerId: null, customerPhone: null, status: 'delivered' });
    expect(hasEarlierCompletedOrder(current, [current, previous])).toBe(false);
  });
});
