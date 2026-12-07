import { expect, it } from 'vitest';
import { orderMapsUrl, type Order } from '../features/orders/domain/order';
import {
  MAX_TABLE_TIMER_MINUTES,
  createTableTimer,
} from '../features/tables/domain/tableTimer';

const baseOrder: Order = {
  id: '33cf08ba-0a33-485c-8c37-2bf190c6ad03',
  orderNumber: 'ORD-1',
  storeId: null,
  customerName: 'Mona Ali',
  orderType: 'delivery',
  status: 'pending',
  lines: [],
  subtotal: null,
  deliveryFee: null,
  serviceFee: null,
  discount: null,
  total: 100,
  createdAt: null,
  address: null,
  notes: null,
  paymentMethod: null,
};

it('builds the maps URL from coordinates when present (QR target)', () => {
  const url = orderMapsUrl({ ...baseOrder, latitude: 26.5585141, longitude: 31.7141155 });
  expect(url).toBe('https://www.google.com/maps/search/?api=1&query=26.5585141,31.7141155');
});

it('falls back to the address text so the QR code is still generated', () => {
  const url = orderMapsUrl({
    ...baseOrder,
    address: 'منزل ٢, الشرق عند مبنى الاسكان, Sohag',
  });
  expect(url).toContain('https://www.google.com/maps/search/?api=1&query=');
  expect(url).toContain(encodeURIComponent('Sohag'));
});

it('returns null when there is neither coordinates nor address text', () => {
  expect(orderMapsUrl(baseOrder)).toBeNull();
  expect(orderMapsUrl({ ...baseOrder, address: '415d4d3d-2625-4c7c-a677-f2f7fbcb7304' })).toBeNull();
});

it('caps table release timers at two hours', () => {
  expect(MAX_TABLE_TIMER_MINUTES).toBe(120);
  const now = 1_700_000_000_000;
  const timer = createTableTimer('store', 'table', 'order', 300, now);
  expect(timer.durationMinutes).toBe(120);
  expect(timer.endsAt - now).toBe(120 * 60_000);
  expect(createTableTimer('store', 'table', 'order', 45, now).durationMinutes).toBe(45);
});
