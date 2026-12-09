import { afterEach, expect, it, vi } from 'vitest';
import { getMyOrders, getOrders, updateOrderStatus } from '../features/orders/api/order.api';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';

const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const orderId = '11af08ba-0a33-485c-8c37-2bf190c6ad05';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);
const row = { id: orderId, userId: ownerId, storeId, orderType: 2, status: 0, totalAmount: 20, items: [] };
const response = (data: unknown) => new Response(JSON.stringify({ isSucceeded: true, data }), { status: 200 });

afterEach(() => { vi.unstubAllGlobals(); resetApiAuth(); });

it('covers Order GetAll and GetMyOrders read routes', async () => {
  const calls: string[] = [];
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    return response({ items: [row], totalCount: 1, totalPages: 1, pageNumber: 1 });
  }));
  await getOrders(scope, { pageNumber: 1, pageSize: 10 }, undefined, { enrich: false });
  await getMyOrders({ pageNumber: 1, pageSize: 10 });
  expect(calls).toEqual([
    `https://luqma-api.runasp.net/api/Order/GetAll?storeId=${storeId}&pageNumber=1&pageSize=10`,
    'https://luqma-api.runasp.net/api/Order/GetMyOrders?pageNumber=1&pageSize=10',
  ]);
});

it('covers Order UpdateStatus route and enum-serialized body without live writes', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return response({ ...row, status: 1 });
  }));
  await updateOrderStatus(scope, orderId, 'confirmed', undefined);
  const updateCall = calls.find((call) => call.url.endsWith(`/api/Order/UpdateStatus/${orderId}`));
  expect(updateCall).toBeDefined();
  expect(updateCall!.init.method).toBe('PUT');
  expect(JSON.parse(updateCall!.init.body as string)).toEqual({ status: 1 });
});
