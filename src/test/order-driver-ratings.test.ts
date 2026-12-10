import { expect, it, vi } from 'vitest';
import {
  mapOrder,
  serializeUpdateOrderStatusRequest,
} from '../features/orders/api/order.api';
import { OrdersCubit } from '../features/orders/cubit/ordersCubit';
import type { Order } from '../features/orders/domain/order';
import { canAssignDeliveryDriver } from '../features/orders/domain/orderStatus';
import type { DeliveryDriverData } from '../features/deliveryDrivers/api/deliveryDriver.types';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';
import {
  averageOfRatings,
  mapStoreRatingsPage,
  ratingDistribution,
} from '../features/store/domain/storeRating';

const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const driverId = '22bf08ba-0a33-485c-8c37-2bf190c6ad09';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);

const readyOrder: Order = {
  id: '33cf08ba-0a33-485c-8c37-2bf190c6ad03',
  orderNumber: 'ORD-77',
  storeId,
  customerName: 'Mona Ali',
  customerPhone: '01001234567',
  orderType: 'delivery',
  status: 'ready',
  lines: [{ name: 'Meal', quantity: 1, unitPrice: 100 }],
  subtotal: 100,
  deliveryFee: 15,
  serviceFee: null,
  discount: null,
  total: 115,
  createdAt: '2026-12-02T10:00:00.000Z',
  address: 'Sohag — 15th Street',
  notes: null,
  paymentMethod: 'cash',
};

const driver: DeliveryDriverData = {
  id: driverId,
  storeId,
  name: 'Mahmoud Driver',
  phoneNumber: '01007654321',
  motorcycleNumber: 'ABC 123',
  isActive: true,
};

const pageOf = (orders: Order[]) => ({
  orders,
  pageNumber: 1,
  pageSize: 10,
  totalCount: orders.length,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
});

it('serializes UpdateStatus with the enum status and optional driver id', () => {
  // Ready is OrderStatus 3 — assignment must never send a hard-coded 0.
  expect(serializeUpdateOrderStatusRequest('ready')).toEqual({ status: 3 });
  expect(serializeUpdateOrderStatusRequest('preparing', null)).toEqual({
    status: 2,
    deliveryDriverId: null,
  });
  expect(serializeUpdateOrderStatusRequest('ready', driverId)).toEqual({
    status: 3,
    deliveryDriverId: driverId,
  });
  expect(serializeUpdateOrderStatusRequest('on_the_way', driverId)).toEqual({
    status: 4,
    deliveryDriverId: driverId,
  });
  expect(() => serializeUpdateOrderStatusRequest('ready', 'not-a-uuid')).toThrow();
});

it('maps the assigned driver, customer phone and coordinates from an order payload', () => {
  const order = mapOrder({
    id: readyOrder.id,
    storeId,
    orderType: 2,
    status: 3,
    totalAmount: 115,
    customerPhone: '01001234567',
    latitude: 26.55,
    longitude: 31.69,
    deliveryDriver: {
      id: driverId,
      name: 'Mahmoud Driver',
      phoneNumber: '01007654321',
      motorcycleNumber: 'ABC 123',
    },
  });
  expect(order.deliveryDriverId).toBe(driverId);
  expect(order.deliveryDriver?.name).toBe('Mahmoud Driver');
  expect(order.customerPhone).toBe('01001234567');
  expect(order.latitude).toBe(26.55);
  expect(order.longitude).toBe(31.69);
});

it('only allows driver assignment for Ready delivery orders', () => {
  expect(canAssignDeliveryDriver('ready', 'delivery')).toBe(true);
  expect(canAssignDeliveryDriver('preparing', 'delivery')).toBe(false);
  expect(canAssignDeliveryDriver('ready', 'pickup')).toBe(false);
  expect(canAssignDeliveryDriver('on_the_way', 'delivery')).toBe(false);
});

it('assigns a driver through the repository and preserves the Ready status', async () => {
  const assignDriver = vi.fn().mockResolvedValue({
    ...readyOrder,
    deliveryDriverId: driverId,
    deliveryDriver: {
      id: driverId,
      name: driver.name,
      phoneNumber: driver.phoneNumber,
      motorcycleNumber: driver.motorcycleNumber,
    },
  });
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([readyOrder])),
    updateOrderStatus: vi.fn(),
    assignDriver,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));

  expect(await cubit.assignDriver(readyOrder.id, driver)).toBe(true);
  expect(assignDriver).toHaveBeenCalledWith(scope, readyOrder.id, 'ready', driverId);
  const updated = cubit.getState().orders[0];
  expect(updated.status).toBe('ready');
  expect(updated.deliveryDriverId).toBe(driverId);
  expect(updated.deliveryDriver?.name).toBe('Mahmoud Driver');
  cubit.clearScope();
});

it('rejects inactive drivers, drivers of another store, and non-Ready orders before any request', async () => {
  const assignDriver = vi.fn();
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([readyOrder])),
    updateOrderStatus: vi.fn(),
    assignDriver,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));

  expect(await cubit.assignDriver(readyOrder.id, { ...driver, isActive: false })).toBe(false);
  expect(
    await cubit.assignDriver(readyOrder.id, {
      ...driver,
      storeId: '44df08ba-0a33-485c-8c37-2bf190c6ad03',
    }),
  ).toBe(false);
  expect(assignDriver).not.toHaveBeenCalled();
  cubit.clearScope();

  const preparing: Order = { ...readyOrder, status: 'preparing' };
  const cubit2 = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([preparing])),
    updateOrderStatus: vi.fn(),
    assignDriver,
  });
  cubit2.setScope(scope);
  await vi.waitFor(() => expect(cubit2.getState().status).toBe('success'));
  expect(await cubit2.assignDriver(preparing.id, driver)).toBe(false);
  expect(assignDriver).not.toHaveBeenCalled();
  cubit2.clearScope();
});

it('keeps the order unchanged when the backend rejects the assignment', async () => {
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([readyOrder])),
    updateOrderStatus: vi.fn(),
    assignDriver: vi.fn().mockRejectedValue(new Error('driver unavailable')),
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  expect(await cubit.assignDriver(readyOrder.id, driver)).toBe(false);
  expect(cubit.getState().orders[0].deliveryDriverId).toBeUndefined();
  expect(cubit.getState().orders[0].status).toBe('ready');
  cubit.clearScope();
});

it('preserves the assigned driver when the order advances to OnTheWay', async () => {
  const withDriver: Order = {
    ...readyOrder,
    deliveryDriverId: driverId,
    deliveryDriver: {
      id: driverId,
      name: driver.name,
      phoneNumber: driver.phoneNumber,
      motorcycleNumber: driver.motorcycleNumber,
    },
  };
  const updateOrderStatus = vi.fn().mockResolvedValue({ ...withDriver, status: 'on_the_way' });
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([withDriver])),
    updateOrderStatus,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  expect(await cubit.updateStatus(withDriver.id, 'on_the_way', driver)).toBe(true);
  expect(updateOrderStatus).toHaveBeenCalledWith(
    scope,
    withDriver.id,
    'on_the_way',
    undefined,
    driverId,
  );
  cubit.clearScope();
});

it('preserves the assigned driver when marking a delivery as delivered', async () => {
  const onTheWay: Order = {
    ...readyOrder,
    status: 'on_the_way',
    deliveryDriverId: driverId,
  };
  const updateOrderStatus = vi.fn().mockResolvedValue({ ...onTheWay, status: 'delivered' });
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([onTheWay])),
    updateOrderStatus,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  expect(await cubit.updateStatus(onTheWay.id, 'delivered')).toBe(true);
  expect(updateOrderStatus).toHaveBeenCalledWith(
    scope,
    onTheWay.id,
    'delivered',
    undefined,
    driverId,
  );
  cubit.clearScope();
});

it('maps store ratings defensively and never leaks another store rating', () => {
  const page = mapStoreRatingsPage(
    {
      items: [
        {
          id: 'r1',
          storeId,
          rating: 5,
          comment: 'Great food',
          userName: 'Mona Ali',
          createdAt: '2026-12-01T10:00:00Z',
        },
        { id: 'r2', storeId, rating: 4, comment: null, customerName: 'Omar' },
        {
          id: 'r3',
          storeId: '44df08ba-0a33-485c-8c37-2bf190c6ad03',
          rating: 1,
          comment: 'belongs to another store',
        },
        { id: 'r4', storeId, rating: 99, comment: 'invalid rating' },
      ],
      pageNumber: 1,
      totalPages: 1,
      totalCount: 2,
      hasNextPage: false,
      hasPreviousPage: false,
    },
    scope,
    { pageNumber: 1, pageSize: 10 },
  );
  expect(page.ratings).toHaveLength(2);
  expect(page.ratings[0]).toMatchObject({ rating: 5, comment: 'Great food', authorName: 'Mona Ali' });
  expect(averageOfRatings(page.ratings)).toBe(4.5);
  expect(ratingDistribution(page.ratings)).toEqual([
    { stars: 5, count: 1 },
    { stars: 4, count: 1 },
    { stars: 3, count: 0 },
    { stars: 2, count: 0 },
    { stars: 1, count: 0 },
  ]);
});

it('confirms a delivery order without selecting a driver before Ready (status 3)', async () => {
  const pending: Order = { ...readyOrder, status: 'pending', deliveryDriverId: undefined, deliveryDriver: undefined };
  const updateOrderStatus = vi.fn().mockResolvedValue({ ...pending, status: 'confirmed' });
  const cubit = new OrdersCubit({
    getOrders: vi.fn().mockResolvedValue(pageOf([pending])),
    updateOrderStatus,
  });
  cubit.setScope(scope);
  await vi.waitFor(() => expect(cubit.getState().status).toBe('success'));
  expect(await cubit.updateStatus(pending.id, 'confirmed')).toBe(true);
  expect(updateOrderStatus).toHaveBeenCalledWith(scope, pending.id, 'confirmed', undefined, null);
  expect(cubit.getState().orders[0].status).toBe('confirmed');
  expect(cubit.getState().orders[0].deliveryDriverId).toBeUndefined();
  cubit.clearScope();
});

it('parses a nested address object and its coordinates from an order payload', () => {
  const order = mapOrder({
    id: readyOrder.id,
    storeId,
    orderType: 2,
    status: 3,
    totalAmount: 115,
    address: {
      title: 'Home',
      details: 'Building 4, Floor 2',
      district: 'Girga',
      city: 'Sohag',
      latitude: 26.33,
      longitude: 31.89,
    },
  });
  expect(order.address).toBe('Home, Building 4, Floor 2, Girga, Sohag');
  expect(order.latitude).toBe(26.33);
  expect(order.longitude).toBe(31.89);
});
