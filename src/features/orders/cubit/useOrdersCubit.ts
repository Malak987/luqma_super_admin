import { useEffect, useState, useSyncExternalStore } from 'react';
import type { OwnerStoreScope } from '../../store/domain/ownership';
import { getTables, setTableActive } from '../../tables/api/table.api';
import { assignOrderDriver, getOrders, updateOrderStatus } from '../api/order.api';
import { OrdersCubit, type OrdersRepository, type OrdersState } from './ordersCubit';

const defaultRepository: OrdersRepository = {
  deactivateTable: async (scope, tableId) => {
    const tables = await getTables(scope);
    const table = tables.find((item) => item.id === tableId);
    if (!table) throw new Error('Order table is outside the verified store.');
    if (table.isActive) await setTableActive(scope, tableId, false);
  },
  getOrders: (scope, query, signal) => getOrders(scope, query, signal),
  updateOrderStatus: (scope, id, status, signal, deliveryDriverId) =>
    updateOrderStatus(scope, id, status, signal, deliveryDriverId),
  assignDriver: (scope, id, currentStatus, deliveryDriverId, signal) =>
    assignOrderDriver(scope, id, currentStatus, deliveryDriverId, signal),
};

/**
 * React binding for {@link OrdersCubit}. Creates one Cubit per mounted page,
 * binds the verified Owner scope, and re-renders on every emitted state.
 */
export function useOrdersCubit(
  scope: OwnerStoreScope | null,
  repository: OrdersRepository = defaultRepository,
): { state: OrdersState; cubit: OrdersCubit } {
  const [cubit] = useState(() => new OrdersCubit(repository));

  useEffect(() => {
    cubit.setScope(scope);
  }, [cubit, scope]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void cubit.silentRefresh();
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      cubit.clearScope();
    };
  }, [cubit]);

  const state = useSyncExternalStore(cubit.subscribe, cubit.getState, cubit.getState);

  return { state, cubit };
}
