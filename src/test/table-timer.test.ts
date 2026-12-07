import { expect, it } from 'vitest';
import {
  activeTimerFor,
  createTableTimer,
  expiredTimers,
  formatCountdown,
  loadTableTimers,
  removeTableTimer,
  saveTableTimers,
  upsertTableTimer,
} from '../features/tables/domain/tableTimer';
import { mapOrder } from '../features/orders/api/order.api';

const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const tableId = '11af08ba-0a33-485c-8c37-2bf190c6ad20';
const orderId = '11af08ba-0a33-485c-8c37-2bf190c6ad10';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

it('creates, persists and counts down a 30-minute table release timer', () => {
  const storage = fakeStorage();
  const start = 1_000_000;
  const timer = createTableTimer(storeId, tableId, orderId, 30, start);
  expect(timer.endsAt).toBe(start + 30 * 60_000);

  saveTableTimers([timer], storage);
  const loaded = loadTableTimers(storage);
  expect(loaded).toHaveLength(1);

  // Still counting 10 minutes in; expired after 30.
  expect(activeTimerFor(loaded, storeId, tableId, start + 10 * 60_000)?.orderId).toBe(orderId);
  expect(activeTimerFor(loaded, storeId, tableId, start + 31 * 60_000)).toBeNull();
  expect(expiredTimers(loaded, storeId, start + 31 * 60_000)).toHaveLength(1);
  // Another store's timers are never touched.
  expect(expiredTimers(loaded, '11af08ba-0a33-485c-8c37-2bf190c6ad99', start + 31 * 60_000)).toHaveLength(0);

  expect(formatCountdown(24 * 60_000 + 10_000)).toBe('24:10');
  expect(formatCountdown(65 * 60_000)).toBe('1:05:00');

  const removed = removeTableTimer(loaded, storeId, tableId);
  expect(removed).toHaveLength(0);
});

it('replaces the timer when the cashier restarts it for the same table', () => {
  const first = createTableTimer(storeId, tableId, orderId, 30, 0);
  const second = createTableTimer(storeId, tableId, orderId, 45, 0);
  const list = upsertTableTimer([first], second);
  expect(list).toHaveLength(1);
  expect(list[0].durationMinutes).toBe(45);
});

it('parses the menu item photo into the order line for the cashier view', () => {
  const order = mapOrder({
    id: orderId,
    storeId,
    orderType: 2,
    status: 0,
    totalAmount: 185,
    items: [
      {
        nameAr: 'أجنحة بروست حارة',
        nameEn: 'Spicy Broasted Wings',
        imageUrl: 'https://images.example/wings.jpg',
        quantity: 2,
        unitPrice: 62.5,
      },
    ],
  });
  expect(order.lines[0].imageUrl).toBe('https://images.example/wings.jpg');
  expect(order.lines[0].quantity).toBe(2);
});

import { afterEach, vi } from 'vitest';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import { clearMenuItemImageCache, getMenuItemImageMap } from '../features/orders/api/orderItemImages';

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiAuth();
  clearMenuItemImageCache();
});

it('resolves item photos from the owner store menu (GetAll scoped by storeId)', async () => {
  const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
  const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  const fetch = vi.fn(async (url: string) => {
    expect(url).toContain('/api/MenuItem/GetAll');
    expect(url).toContain(`storeId=${storeId}`);
    return new Response(
      JSON.stringify({
        isSucceeded: true,
        data: {
          items: [
            { id: 'b8e0b9af-92aa-4c9d-b463-72ce26b428b6', imageUrl: 'https://images.example/wings.jpg' },
            { id: 'not-a-uuid', imageUrl: 'https://images.example/ignored.jpg' },
          ],
          totalPages: 1,
        },
      }),
      { status: 200 },
    );
  });
  vi.stubGlobal('fetch', fetch);

  const map = await getMenuItemImageMap(scope);
  expect(map.get('b8e0b9af-92aa-4c9d-b463-72ce26b428b6')).toBe('https://images.example/wings.jpg');
  expect(map.size).toBe(1);

  // Second call is served from the 5-minute cache.
  await getMenuItemImageMap(scope);
  expect(fetch).toHaveBeenCalledTimes(1);
});
