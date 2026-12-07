import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ToastContext } from '../components/feedback/ToastContext';
import { OrdersCubit, initialOrdersState } from '../features/orders/cubit/ordersCubit';
import { useOrdersCubit } from '../features/orders/cubit/useOrdersCubit';
import type { Order } from '../features/orders/domain/order';
import { sortOrdersNewestFirst } from '../features/orders/domain/order';
import { parseOrderType, orderTypeToInt, allowedOwnerStatuses } from '../features/orders/domain/orderStatus';
import OrdersPage from '../features/orders/OrdersPage';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import { StoreContext } from '../features/store/session/context';
import { I18nContext } from '../i18n/context';
import { en } from '../i18n/en';

vi.mock('../features/orders/cubit/useOrdersCubit', () => ({ useOrdersCubit: vi.fn() }));

const order: Order = {
  id: 'sample-order-id',
  orderNumber: 'ORD-123',
  storeId: null,
  customerName: 'Sample Customer',
  orderType: 'delivery',
  status: 'pending',
  lines: [],
  subtotal: null,
  deliveryFee: null,
  serviceFee: null,
  discount: null,
  total: 300,
  createdAt: null,
  address: null,
  notes: null,
  paymentMethod: null,
};

const result = {
  orders: [order],
  pageNumber: 1,
  pageSize: 10,
  totalCount: 1,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
};

it('renders the Orders heading and the loaded order reference', () => {
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(result),
    updateOrderStatus: vi.fn(),
  });
  vi.mocked(useOrdersCubit).mockReturnValue({
    cubit,
    state: { ...initialOrdersState, ...result, status: 'success' },
  });
  const markup = renderToStaticMarkup(
    <I18nContext.Provider value={{
      locale: 'en', dir: 'ltr', t: (key) => en[key],
      setLocale: vi.fn(), toggleLocale: vi.fn(),
    }}>
      <ToastContext.Provider value={{ toast: vi.fn(), dismiss: vi.fn() }}>
        <StoreContext.Provider value={{
          store: null, scope: null, status: 'idle', error: null, saving: false, saveError: null,
          reload: vi.fn(), updateStore: vi.fn(), uploadIcon: vi.fn(), clearSaveError: vi.fn(),
        }}>
          <MemoryRouter>
            <OrdersPage />
          </MemoryRouter>
        </StoreContext.Provider>
      </ToastContext.Provider>
    </I18nContext.Provider>,
  );
  expect(markup).toMatch(/<h1[^>]*>Orders<\/h1>/);
  expect(markup).toContain('ORD-123');
  expect(markup).toContain('Sample Customer');
});

it('loads orders after effect cleanup and setup with the same store scope', async () => {
  const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
  const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
  const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);
  const getOrders = vi.fn().mockResolvedValue(result);
  const cubit = new OrdersCubit({ getOrders, updateOrderStatus: vi.fn() });

  cubit.setScope(scope);
  cubit.clearScope();
  cubit.setScope(scope);

  expect(getOrders).toHaveBeenCalledTimes(2);
  expect(getOrders.mock.calls[0][2].aborted).toBe(true);
  await vi.waitFor(() => expect(cubit.getState()).toMatchObject({
    status: 'success',
    orders: [order],
  }));
});

it('refreshes silently, preserves existing data on failure and deduplicates overlapping refreshes', async () => {
  const scope = createVerifiedOwnerStoreScope({
    storeId: '11af08ba-0a33-485c-8c37-2bf190c6ad03',
    ownerId: 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44',
  }, 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44');
  const getOrders = vi.fn().mockResolvedValue(result);
  const cubit = new OrdersCubit({ getOrders, updateOrderStatus: vi.fn() });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  const before = cubit.getState().orders;
  let rejectRefresh!: (error: Error) => void;
  getOrders.mockImplementationOnce(() => new Promise((_, reject) => { rejectRefresh = reject; }));
  const refresh = cubit.silentRefresh();
  await cubit.silentRefresh();
  expect(getOrders).toHaveBeenCalledTimes(2);
  expect(cubit.getState().status).toBe('success');
  expect(cubit.getState().orders).toBe(before);
  rejectRefresh(new Error('offline'));
  await refresh;
  expect(cubit.getState().orders).toBe(before);
  expect(cubit.getState().refreshError).toBeInstanceOf(Error);
  cubit.clearScope();
});

it('confirms before deactivating the table, and prevents backward status changes', async () => {
  const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
  const scope = createVerifiedOwnerStoreScope({
    storeId: '11af08ba-0a33-485c-8c37-2bf190c6ad03', ownerId,
  }, ownerId);
  const tableId = '11af08ba-0a33-485c-8c37-2bf190c6ad04';
  const updateOrderStatus = vi.fn().mockResolvedValue({ ...order, tableId, status: 'confirmed' });
  const deactivateTable = vi.fn().mockResolvedValue(undefined);
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue({ ...result, orders: [{ ...order, tableId }] }),
    updateOrderStatus, deactivateTable,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  expect(await cubit.updateStatus(order.id, 'confirmed')).toBe(true);
  expect(deactivateTable).toHaveBeenCalledWith(scope, tableId);
  expect(updateOrderStatus.mock.invocationCallOrder[0]).toBeLessThan(deactivateTable.mock.invocationCallOrder[0]);
  expect(await cubit.updateStatus(order.id, 'pending')).toBe(false);
  // Cancelling stays possible after confirmation (before dispatch).
  expect(await cubit.updateStatus(order.id, 'cancelled')).toBe(true);
  expect(updateOrderStatus).toHaveBeenCalledTimes(2);
});

it('does not deactivate a table when confirmation fails', async () => {
  const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
  const scope = createVerifiedOwnerStoreScope({
    storeId: '11af08ba-0a33-485c-8c37-2bf190c6ad03', ownerId,
  }, ownerId);
  const deactivateTable = vi.fn();
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue({ ...result, orders: [{ ...order, tableId: 'table' }] }),
    updateOrderStatus: vi.fn().mockRejectedValue(new Error('rejected')), deactivateTable,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  expect(await cubit.updateStatus(order.id, 'confirmed')).toBe(false);
  expect(deactivateTable).not.toHaveBeenCalled();
});

it('sorts newest first with undated orders last, without mutating the input', () => {
  const older = { ...order, id: 'old', createdAt: '2026-12-01T10:00:00Z' };
  const newer = { ...order, id: 'new', createdAt: '2026-12-02T10:00:00Z' };
  const input = [order, older, newer];
  expect(sortOrdersNewestFirst(input).map((item) => item.id)).toEqual(['new', 'old', order.id]);
  expect(input[0]).toBe(order);
});

it('uses the verified backend order types and restricts Owner actions', () => {
  expect(parseOrderType(0)).toBe('pickup');
  expect(parseOrderType(1)).toBe('dine_in');
  expect(parseOrderType(2)).toBe('delivery');
  expect(orderTypeToInt('delivery')).toBe(2);
  expect(allowedOwnerStatuses('confirmed', 'delivery')).not.toContain('pending');
  expect(allowedOwnerStatuses('confirmed', 'delivery')).toContain('cancelled');
  expect(allowedOwnerStatuses('preparing', 'dine_in')).toContain('cancelled');
  expect(allowedOwnerStatuses('on_the_way', 'delivery')).not.toContain('cancelled');
  expect(allowedOwnerStatuses('ready', 'pickup')).not.toContain('on_the_way');
  expect(allowedOwnerStatuses('delivered', 'delivery')).toEqual([]);
  // Sequential lifecycle: exactly one step forward — never jump to Ready.
  expect(allowedOwnerStatuses('pending', 'delivery')).toEqual(['confirmed', 'cancelled']);
  expect(allowedOwnerStatuses('confirmed', 'delivery')).toEqual(['preparing', 'cancelled']);
  expect(allowedOwnerStatuses('preparing', 'delivery')).toEqual(['ready', 'cancelled']);
  expect(allowedOwnerStatuses('preparing', 'delivery')).not.toContain('delivered');
  expect(allowedOwnerStatuses('ready', 'delivery')).toEqual(['on_the_way', 'cancelled']);
  expect(allowedOwnerStatuses('ready', 'pickup')).toEqual(['delivered', 'cancelled']);
  expect(allowedOwnerStatuses('on_the_way', 'delivery')).toEqual(['delivered']);
  expect(allowedOwnerStatuses('cancelled', 'delivery')).toEqual([]);
});

it('refreshes a tracked order after the Owner navigates to another page', async () => {
  const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
  const scope = createVerifiedOwnerStoreScope({
    storeId: '11af08ba-0a33-485c-8c37-2bf190c6ad03', ownerId,
  }, ownerId);
  let changed = false;
  const getOrders = vi.fn(async (_scope, query) => ({
    ...result, pageNumber: query.pageNumber, totalPages: 2,
    orders: query.pageNumber === 1 ? [{ ...order, notes: changed ? 'Updated' : 'Original' }] : [],
  }));
  const cubit = new OrdersCubit({ getOrders, updateOrderStatus: vi.fn() });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  cubit.trackOrders([cubit.getState().orders[0]]);
  cubit.setPage(2);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  changed = true;
  await cubit.silentRefresh();
  expect(cubit.getState().pageNumber).toBe(2);
  expect(cubit.getState().trackedOrders[order.id].notes).toBe('Updated');
  cubit.trackOrders([]);
  expect(cubit.getState().trackedOrders).toEqual({});
});

it('ignores a stale list response arriving after a newer filtered request', async () => {
  const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
  const scope = createVerifiedOwnerStoreScope({
    storeId: '11af08ba-0a33-485c-8c37-2bf190c6ad03', ownerId,
  }, ownerId);
  let resolveOld!: (value: typeof result) => void;
  const getOrders = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValue({ ...result, orders: [{ ...order, status: 'ready' }] });
  const cubit = new OrdersCubit({ getOrders, updateOrderStatus: vi.fn() });
  cubit.setScope(scope);
  cubit.setStatusFilter('ready');
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  resolveOld(result);
  await Promise.resolve();
  expect(cubit.getState().orders[0].status).toBe('ready');
});
