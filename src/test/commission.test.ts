import { expect, it } from 'vitest';
import { mapCommissionSummary } from '../features/commission/api/commission.api';
import { calculateCommissionStats } from '../features/commission/domain/commission';
import type { Order } from '../features/orders/domain/order';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';

const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const otherStoreId = '11af08ba-0a33-485c-8c37-2bf190c6ad99';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);

function order(partial: Partial<Order>): Order {
  return {
    id: '11af08ba-0a33-485c-8c37-2bf190c6ad10',
    orderNumber: null,
    storeId,
    customerName: 'Customer',
    orderType: 'delivery',
    status: 'delivered',
    lines: [],
    subtotal: 100,
    deliveryFee: 0,
    serviceFee: null,
    discount: null,
    total: 100,
    createdAt: '2026-12-03T00:00:00.000Z',
    address: null,
    notes: null,
    paymentMethod: null,
    commissionRate: 5,
    commissionAmount: 5,
    isCommissionCollected: false,
    ...partial,
  };
}

const orders: Order[] = [
  order({ status: 'delivered', orderType: 'delivery', subtotal: 155, deliveryFee: 30, total: 185, commissionAmount: 7.75 }),
  order({ status: 'cancelled', orderType: 'pickup', subtotal: 125, deliveryFee: 0, total: 125, commissionAmount: 6.25 }),
  order({ status: 'delivered', orderType: 'dine_in', subtotal: 310, deliveryFee: 0, total: 310, commissionAmount: 15.5, isCommissionCollected: true }),
  order({ status: 'pending', orderType: 'delivery', subtotal: 185, deliveryFee: 30, total: 215, commissionAmount: 9.25 }),
];

it('calculates totals, channels and the collection ledger from orders + summary', () => {
  const stats = calculateCommissionStats(orders, {
    storeId,
    storeNameAr: 'ماروسكا',
    storeNameEn: 'Marouska',
    pendingCommission: 17,
    pendingOrdersCount: 2,
    lastCollectedAt: null,
  });

  expect(stats.totalOrders).toBe(4);
  expect(stats.deliveredOrders).toBe(2);
  expect(stats.cancelledOrders).toBe(1);
  expect(stats.inProgressOrders).toBe(1);
  // App orders = delivery + pickup; dine-in tables stay separate.
  expect(stats.appOrders).toBe(3);
  expect(stats.dineInOrders).toBe(1);
  // Commission base excludes cancelled orders and delivery fees.
  expect(stats.itemsSubtotal).toBe(650);
  expect(stats.deliveryFees).toBe(60);
  expect(stats.totalSales).toBe(710);
  expect(stats.cancelledCommission).toBe(6.25);
  expect(stats.collectedCommission).toBe(15.5);
  // The official summary wins for the amount still due.
  expect(stats.pendingCommission).toBe(17);
  expect(stats.pendingOrdersCount).toBe(2);
  expect(stats.averageCommissionPerPendingOrder).toBe(8.5);
  expect(stats.commissionRate).toBe(5);
  expect(stats.completionRate).toBeCloseTo(200 / 3);
  expect(stats.cancellationRate).toBe(25);
});

it('falls back to order math when the summary is unavailable', () => {
  const stats = calculateCommissionStats(orders, null);
  expect(stats.pendingCommission).toBe(17);
  expect(stats.pendingOrdersCount).toBe(2);
});

it('maps only the verified store entry from GetMySummary', () => {
  const summary = mapCommissionSummary(
    [
      {
        storeId,
        storeNameAr: 'ماروسكا',
        storeNameEn: 'Marouska',
        pendingCommission: 66.5,
        pendingOrdersCount: 7,
        lastCollectedAt: null,
      },
    ],
    scope,
  );
  expect(summary).toMatchObject({ pendingCommission: 66.5, pendingOrdersCount: 7, lastCollectedAt: null });
  expect(mapCommissionSummary([], scope)).toBeNull();
});

it('rejects a commission summary that belongs to another restaurant', () => {
  expect(() =>
    mapCommissionSummary([{ storeId: otherStoreId, pendingCommission: 10, pendingOrdersCount: 1 }], scope),
  ).toThrowError(/another restaurant/);
});
