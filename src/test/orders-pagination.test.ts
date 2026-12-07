import { afterEach, expect, it, vi } from 'vitest';
import { getAllOrders } from '../features/orders/api/order.api';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';

const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiAuth();
});

function orderItem(idSuffix: string) {
  return {
    id: `33cf08ba-0a33-485c-8c37-2bf190c6ad${idSuffix}`,
    storeId,
    orderNumber: `ORD-${idSuffix}`,
    customerName: 'Mona Ali',
    status: 0,
    orderType: 2,
    total: 100,
    items: [],
    createdDateTime: '2026-12-03T10:00:00.000Z',
  };
}

it('fetches every order page and preserves page order', async () => {
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  const requestedPages: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const pageNumber = Number(new URL(url).searchParams.get('pageNumber'));
      requestedPages.push(pageNumber);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Small delay so parallel requests actually overlap.
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return new Response(
        JSON.stringify({
          isSucceeded: true,
          data: {
            items: [orderItem(`0${pageNumber}`)],
            totalCount: 3,
            totalPages: 3,
            pageNumber,
          },
        }),
        { status: 200 },
      );
    }),
  );

  const orders = await getAllOrders(scope);

  expect(requestedPages).toEqual([1, 2, 3]);
  expect(orders.map((order) => order.orderNumber)).toEqual(['ORD-01', 'ORD-02', 'ORD-03']);
  // Pages 2 and 3 are requested in parallel (overlapping), not sequentially.
  expect(maxInFlight).toBeGreaterThan(1);
});
