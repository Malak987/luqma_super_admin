import { ApiError } from '../../../lib/api/errors';
import { sameUuid } from '../../../lib/uuid';
import type { DeliveryDriverData } from '../../deliveryDrivers/api/deliveryDriver.types';
import type { OwnerStoreScope } from '../../store/domain/ownership';
import { sortOrdersNewestFirst, type Order } from '../domain/order';
import {
  allowedOwnerStatuses,
  canAssignDeliveryDriver,
  type OrderStatus,
  type OrderType,
} from '../domain/orderStatus';
import type { OrdersPageResult, OrdersQuery } from '../api/order.types';

export const ORDERS_DEFAULT_PAGE_SIZE = 10;

export type OrdersLoadStatus = 'idle' | 'loading' | 'success' | 'error';
export type OrderStatusFilter = OrderStatus | 'all';
export type OrderTypeFilter = OrderType | 'all';

export interface OrdersState {
  status: OrdersLoadStatus;
  orders: Order[];
  trackedOrders: Record<string, Order>;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  statusFilter: OrderStatusFilter;
  orderTypeFilter: OrderTypeFilter;
  /** Client-side search over the loaded page (the API has no search param). */
  search: string;
  error: unknown;
  updatingId: string | null;
  updateError: unknown;
  tableSyncError: unknown;
  lastLoadedAt: number | null;
  refreshError: unknown;
}

export const initialOrdersState: OrdersState = {
  status: 'idle',
  orders: [],
  trackedOrders: {},
  pageNumber: 1,
  pageSize: ORDERS_DEFAULT_PAGE_SIZE,
  totalCount: 0,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
  statusFilter: 'all',
  orderTypeFilter: 'all',
  search: '',
  error: null,
  updatingId: null,
  updateError: null,
  tableSyncError: null,
  lastLoadedAt: null,
  refreshError: null,
};

/**
 * Data-layer port (Clean Architecture): the Cubit depends on this interface,
 * never on HTTP directly. The production implementation delegates to
 * `order.api.ts`; tests inject a fake.
 */
export interface OrdersRepository {
  getOrders(
    scope: OwnerStoreScope | null | undefined,
    query: OrdersQuery,
    signal?: AbortSignal,
  ): Promise<OrdersPageResult>;
  deactivateTable?: (scope: OwnerStoreScope, tableId: string) => Promise<void>;
  updateOrderStatus(
    scope: OwnerStoreScope | null | undefined,
    id: string,
    status: OrderStatus,
    signal?: AbortSignal,
    deliveryDriverId?: string | null,
  ): Promise<Order | void>;
  /**
   * Assigns a restaurant driver to a Ready delivery order via UpdateStatus
   * with the current status + `deliveryDriverId`. Optional in the port so
   * test doubles stay valid; the production repository always provides it.
   */
  assignDriver?(
    scope: OwnerStoreScope | null | undefined,
    id: string,
    currentStatus: OrderStatus,
    deliveryDriverId: string,
    signal?: AbortSignal,
  ): Promise<Order | void>;
}

type Listener = () => void;

function scopeKey(scope: OwnerStoreScope | null | undefined): string | null {
  return scope ? `${scope.ownerId}:${scope.storeId}` : null;
}

/**
 * OrdersCubit — the presentation state holder (Cubit pattern).
 *
 * Owns filtering, server pagination, loading/error states, and status
 * updates for the Owner's orders. All network access goes through the
 * injected {@link OrdersRepository}; the Cubit itself is framework-agnostic
 * and unit-testable without React or HTTP.
 */
export class OrdersCubit {
  private state: OrdersState = initialOrdersState;
  private readonly listeners = new Set<Listener>();
  private scope: OwnerStoreScope | null | undefined;
  private requestId = 0;
  private controller: AbortController | null = null;
  private scopeRevision = 0;
  private readonly trackedPages = new Map<string, OrdersQuery>();

  constructor(private readonly repository: OrdersRepository) {}

  getState = (): OrdersState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<OrdersState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** Binds the verified Owner store scope; reloads when the scope changes. */
  setScope(scope: OwnerStoreScope | null): void {
    if (this.scope !== undefined && scopeKey(scope) === scopeKey(this.scope)) {
      return;
    }
    this.clearScope();
    this.scope = scope;
    void this.load();
  }

  load(silent = false): Promise<void> {
    if (this.state.updatingId !== null) return Promise.resolve();
    if (silent && (this.controller !== null || this.state.updatingId !== null)) {
      return Promise.resolve();
    }
    const scope = this.scope;
    if (!scope) {
      this.emit({
        status: 'error',
        orders: [],
        error: new ApiError(
          'ownership-unverified',
          'The authenticated owner restaurant could not be verified.',
        ),
      });
      return Promise.resolve();
    }

    const requestId = ++this.requestId;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;

    const query: OrdersQuery = {
      pageNumber: this.state.pageNumber,
      pageSize: this.state.pageSize,
      ...(this.state.statusFilter !== 'all' ? { status: this.state.statusFilter } : {}),
      ...(this.state.orderTypeFilter !== 'all' ? { orderType: this.state.orderTypeFilter } : {}),
    };

    if (!silent) this.emit({ status: 'loading', error: null });

    return this.repository
      .getOrders(scope, query, controller.signal)
      .then(async (result) => {
        const trackedOrders = { ...this.state.trackedOrders };
        if (silent && this.trackedPages.size > 0) {
          const pages = new Map([...this.trackedPages.values()].map((trackedQuery) => [JSON.stringify(trackedQuery), trackedQuery]));
          pages.delete(JSON.stringify(query));
          const snapshots = await Promise.all([...pages.values()].map((trackedQuery) =>
            this.repository.getOrders(scope, trackedQuery, controller.signal)
              .catch(() => null),
          ));
          for (const snapshot of snapshots) {
            for (const order of snapshot?.orders ?? []) {
              if (this.trackedPages.has(order.id)) trackedOrders[order.id] = order;
            }
          }
        }
        for (const order of result.orders) {
          if (this.trackedPages.has(order.id)) trackedOrders[order.id] = order;
        }
        if (requestId !== this.requestId || controller.signal.aborted) {
          return;
        }
        this.emit({
          status: 'success',
          trackedOrders,
          orders: sortOrdersNewestFirst(result.orders).map((order) => {
            const previous = this.state.orders.find((item) => item.id === order.id);
            return previous && JSON.stringify(previous) === JSON.stringify(order) ? previous : order;
          }),
          pageNumber: result.pageNumber,
          pageSize: result.pageSize,
          totalCount: result.totalCount,
          totalPages: result.totalPages,
          hasNextPage: result.hasNextPage,
          hasPreviousPage: result.hasPreviousPage,
          error: null,
          lastLoadedAt: Date.now(),
          refreshError: null,
        });
      })
      .catch((caught) => {
        if (requestId !== this.requestId || controller.signal.aborted) {
          return;
        }
        if (caught instanceof Error && caught.name === 'AbortError') {
          return;
        }
        if (silent) {
          this.emit({ refreshError: caught });
        } else {
          this.emit({ status: 'error', orders: [], error: caught });
        }
      })
      .finally(() => {
        if (this.controller === controller) this.controller = null;
      });
  }

  trackOrders(orders: Order[]): void {
    const ids = new Set(orders.map((order) => order.id));
    for (const id of this.trackedPages.keys()) {
      if (!ids.has(id)) this.trackedPages.delete(id);
    }
    const trackedOrders: Record<string, Order> = {};
    for (const order of orders) {
      if (!this.trackedPages.has(order.id)) this.trackedPages.set(order.id, {
        pageNumber: this.state.pageNumber, pageSize: this.state.pageSize,
        ...(this.state.statusFilter !== 'all' ? { status: this.state.statusFilter } : {}),
        ...(this.state.orderTypeFilter !== 'all' ? { orderType: this.state.orderTypeFilter } : {}),
      });
      trackedOrders[order.id] = this.state.trackedOrders[order.id] ?? order;
    }
    this.emit({ trackedOrders });
  }

  silentRefresh(): Promise<void> {
    if (this.state.status !== 'success') return Promise.resolve();
    return this.load(true);
  }

  refresh(): Promise<void> {
    return this.load();
  }

  setStatusFilter(filter: OrderStatusFilter): void {
    if (filter === this.state.statusFilter) {
      return;
    }
    this.emit({ statusFilter: filter, pageNumber: 1 });
    void this.load();
  }

  setOrderTypeFilter(filter: OrderTypeFilter): void {
    if (filter === this.state.orderTypeFilter) {
      return;
    }
    this.emit({ orderTypeFilter: filter, pageNumber: 1 });
    void this.load();
  }

  setSearch(search: string): void {
    if (search === this.state.search) {
      return;
    }
    this.emit({ search });
  }

  setPage(pageNumber: number): void {
    const clamped = Math.max(1, Math.min(pageNumber, Math.max(1, this.state.totalPages)));
    if (clamped === this.state.pageNumber) {
      return;
    }
    this.emit({ pageNumber: clamped });
    void this.load();
  }

  clearUpdateError(): void {
    if (this.state.updateError !== null) {
      this.emit({ updateError: null });
    }
  }

  /**
   * Moves one order to a new status via `PUT /api/Order/UpdateStatus/{id}`.
   * The local list is updated only after the API confirms success; when the
   * active status filter no longer matches, the order leaves the list.
   * Returns true on success so the UI can toast accordingly.
   *
   * Driver selection happens with the Ready → OnTheWay transition (status 3 → 4).
   * Preserve that driver for OnTheWay → Delivered (4 → 5); unrelated status
   * updates explicitly send a null driver ID as required by the API.
   */
  async updateStatus(
    id: string,
    status: OrderStatus,
    driver?: DeliveryDriverData,
  ): Promise<boolean> {
    const scope = this.scope;
    if (!scope || this.state.updatingId !== null) {
      return false;
    }
    const current = this.state.orders.find((order) => order.id === id);
    if (!current || !allowedOwnerStatuses(current.status, current.orderType).includes(status)) return false;
    const dispatchingDelivery = current.status === 'ready' && status === 'on_the_way';
    if (dispatchingDelivery) {
      if (current.orderType !== 'delivery' || !driver || !driver.isActive) return false;
      if (driver.storeId && !sameUuid(driver.storeId, scope.storeId)) return false;
    } else if (driver) {
      return false;
    }
    this.controller?.abort();
    this.controller = null;
    this.requestId += 1;
    const scopeRevision = this.scopeRevision;
    this.emit({ updatingId: id, updateError: null });

    try {
      const driverIdForDispatch = dispatchingDelivery
        ? driver!.id
        : current.status === 'on_the_way' && status === 'delivered'
          ? current.deliveryDriverId ?? null
          : null;
      const updated = await this.repository.updateOrderStatus(
        scope, id, status, undefined, driverIdForDispatch,
      );
      if (this.scopeRevision !== scopeRevision) {
        return false;
      }
      const filter = this.state.statusFilter;
      const removed = filter !== 'all' && filter !== status;
      const orders = this.state.orders
        .map((order) => (order.id === id ? updated ?? { ...order, status } : order))
        .filter((order) => !(removed && order.id === id));
      this.emit({
        trackedOrders: this.state.trackedOrders[id] ? {
          ...this.state.trackedOrders, [id]: updated ?? { ...current, status },
        } : this.state.trackedOrders,
        orders,
        totalCount: removed
          ? Math.max(0, this.state.totalCount - 1)
          : this.state.totalCount,
        updateError: null,
      });
      if (current.status === 'pending' && status !== 'cancelled' && current.tableId) {
        try {
          if (!this.repository.deactivateTable) throw new Error('Table synchronization unavailable.');
          await this.repository.deactivateTable(scope, current.tableId);
        } catch (error) {
          if (this.scopeRevision === scopeRevision) this.emit({ tableSyncError: error });
        }
      }
      if (this.scopeRevision === scopeRevision) this.emit({ updatingId: null });
      return true;
    } catch (caught) {
      if (this.scopeRevision === scopeRevision) {
        this.emit({ updatingId: null, updateError: caught });
      }
      return false;
    }
  }

  /**
   * Assigns one of this restaurant's drivers to a Ready delivery order.
   * Client-side guards mirror the backend rules (order Ready + delivery,
   * driver active and belonging to the verified store scope); the backend
   * remains the authority for availability and ownership, and the order is
   * only updated locally after it confirms. The order status is preserved:
   * the request carries the current Ready status together with the driver.
   * `isActive` is treated strictly as the driver's administrative activation
   * flag — never as proof that the driver is available.
   */
  async assignDriver(id: string, driver: DeliveryDriverData): Promise<boolean> {
    const scope = this.scope;
    if (!scope || this.state.updatingId !== null || !this.repository.assignDriver) {
      return false;
    }
    const current =
      this.state.orders.find((order) => order.id === id) ?? this.state.trackedOrders[id];
    if (!current || !canAssignDeliveryDriver(current.status, current.orderType)) {
      return false;
    }
    if (!driver.isActive) {
      return false;
    }
    if (driver.storeId && !sameUuid(driver.storeId, scope.storeId)) {
      return false;
    }
    this.controller?.abort();
    this.controller = null;
    this.requestId += 1;
    const scopeRevision = this.scopeRevision;
    this.emit({ updatingId: id, updateError: null });

    try {
      const result = await this.repository.assignDriver(scope, id, current.status, driver.id);
      if (this.scopeRevision !== scopeRevision) {
        return false;
      }
      const confirmed: Order = result ?? {
        ...current,
        deliveryDriverId: driver.id,
        deliveryDriver: {
          id: driver.id,
          name: driver.name,
          phoneNumber: driver.phoneNumber || null,
          motorcycleNumber: driver.motorcycleNumber || null,
        },
      };
      if (confirmed.status !== current.status) {
        this.emit({ updatingId: null, updateError: new Error('Driver assignment changed the order status.') });
        return false;
      }
      const merged: Order = {
        ...confirmed,
        deliveryDriverId: confirmed.deliveryDriverId ?? driver.id,
        deliveryDriver: confirmed.deliveryDriver ?? {
          id: driver.id,
          name: driver.name,
          phoneNumber: driver.phoneNumber || null,
          motorcycleNumber: driver.motorcycleNumber || null,
        },
      };
      this.emit({
        orders: this.state.orders.map((order) => (order.id === id ? merged : order)),
        trackedOrders: this.state.trackedOrders[id]
          ? { ...this.state.trackedOrders, [id]: merged }
          : this.state.trackedOrders,
        updatingId: null,
        updateError: null,
      });
      return true;
    } catch (caught) {
      if (this.scopeRevision === scopeRevision) {
        this.emit({ updatingId: null, updateError: caught });
      }
      return false;
    }
  }

  clearScope(): void {
    this.trackedPages.clear();
    this.scope = undefined;
    this.scopeRevision += 1;
    this.requestId += 1;
    this.controller?.abort();
    this.controller = null;
    this.emit(initialOrdersState);
  }
}
