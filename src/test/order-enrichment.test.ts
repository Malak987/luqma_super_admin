import { afterEach, expect, it, vi } from 'vitest';
import { getOrders } from '../features/orders/api/order.api';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { filterOrdersByDate, orderMapsUrl, type Order } from '../features/orders/domain/order';

const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const userId = '11af08ba-0a33-485c-8c37-2bf190c6ad04';
const addressId = '11af08ba-0a33-485c-8c37-2bf190c6ad05';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);
const dto = { id: ownerId, userId, addressId, storeId, orderType: 2, status: 0, totalAmount: 60, items: [] };
function response(data: unknown) { return new Response(JSON.stringify({ isSucceeded: true, data }), { status: 200 }); }
afterEach(() => { vi.unstubAllGlobals(); resetApiAuth(); });

it('enriches customers and addresses with deduplicated authenticated GETs', async () => {
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('/Order/GetAll')) return response({ items: [dto, { ...dto, id: addressId }], totalCount: 2, totalPages: 3, pageNumber: 1 });
    if (url.includes('/Account/GetUserById/')) return response({ id: userId, name: 'Customer Example', phoneNumber: '01000000000' });
    if (url.includes('/Address/GetById/')) return response({ id: addressId, title: 'Home', details: 'Floor 2', city: 'Cairo', latitude: 30.1, longitude: 31.2 });
    throw new Error('Unexpected endpoint');
  });
  vi.stubGlobal('fetch', fetch);
  const page = await getOrders(scope, { pageNumber: 1, pageSize: 10 });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(page.totalPages).toBe(3);
  expect(page.orders[0]).toMatchObject({ customerName: 'Customer Example', customerPhone: '01000000000', address: 'Home, Floor 2, Cairo' });
  expect(orderMapsUrl(page.orders[0])).toBe('https://www.google.com/maps/search/?api=1&query=30.1,31.2');
});

it('keeps the order accessible when party reads are forbidden without invalidating the session', async () => {
  const onUnauthorized = vi.fn();
  configureApiAuth({ getToken: () => 'synthetic-test-token', onUnauthorized });
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url.includes('/Order/GetAll') ? response({ items: [dto], totalCount: 1 }) : new Response('', { status: 403 }),
  ));
  const page = await getOrders(scope, { pageNumber: 1, pageSize: 10 });
  expect(page.orders[0].customerName).toBe('');
  expect(orderMapsUrl(page.orders[0])).toBeNull();
  expect(onUnauthorized).not.toHaveBeenCalled();
});

it('rejects party records with a mismatched identity', async () => {
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/Order/GetAll')
    ? response({ items: [dto], totalCount: 1 })
    : response({ id: storeId, name: 'Other customer', latitude: 30, longitude: 31 }),
  ));
  const page = await getOrders(scope, { pageNumber: 1, pageSize: 10 });
  expect(page.orders[0].customerName).toBe('');
  expect(orderMapsUrl(page.orders[0])).toBeNull();
});

it('validates Maps coordinates and filters local calendar dates inclusively', () => {
  const order = { createdAt: new Date(2026, 11, 2, 12).toISOString(), latitude: 0, longitude: 0 } as Order;
  expect(filterOrdersByDate([order], '2026-12-02', '2026-12-02')).toEqual([order]);
  expect(filterOrdersByDate([order], '2026-12-03', '')).toEqual([]);
  expect(orderMapsUrl(order)).toContain('query=0,0');
  expect(orderMapsUrl({ ...order, latitude: 91 })).toBeNull();
  expect(orderMapsUrl({ ...order, longitude: Infinity })).toBeNull();
  expect(orderMapsUrl({ ...order, latitude: null })).toBeNull();
});
