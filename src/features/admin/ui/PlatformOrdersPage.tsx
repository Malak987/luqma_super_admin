import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Building2, Download, RefreshCw, ShoppingBag } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatCurrency, formatNumber, formatShortDate } from '../../../lib/format';
import { orderStatusMeta } from '../../../lib/status';
import { Button } from '../../../components/ui/Button';
import { EmptyState, PageHeader, SectionCard } from '../../../components/ui/Panel';
import { Avatar, SegmentedControl, StatusBadge } from '../../../components/ui/Primitives';
import { SearchBox } from '../../../components/ui/SearchBox';
import { getStoreResource, updatePlatformOrderStatus } from '../api/admin.api';
import { adminQueries } from '../api/adminQueries';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import { useSwrQuery } from '../../../lib/cache/useSwrQuery';
import { platformOrderStore, type OrderStoreState } from '../../platform/orderStore';
import { Dialog } from '../../../components/ui/Dialog';
import {
  allowedOwnerStatuses,
  getNextOrderStatus,
  ORDER_STATUSES,
} from '../../orders/domain/orderStatus';
import type { NamedEntry, PlatformOrder } from '../domain/admin';
import { itemSalesName, summarizeStoreSales } from '../domain/analytics';
import { hasEarlierCompletedOrder } from '../domain/customerHistory';
import styles from './Admin.module.css';

/**
 * Platform orders, organized per restaurant (the Owner-dashboard pattern):
 * a restaurant rail with live order counts, that restaurant's orders in the
 * middle, and a full detail pane — customer, items, money, commission — on
 * selection. Data: GET /api/Order/GetAll (latest sample, labelled as such);
 * status moves stay sequential via PUT /api/Order/UpdateStatus/{id}.
 */
function subscribeOrderStore(listener: () => void): () => void {
  return platformOrderStore.subscribe(listener);
}

function getOrderStoreState(): OrderStoreState {
  return platformOrderStore.getSnapshot();
}

/**
 * Platform orders — reads the SWR-cached recent-orders sample (5-minute
 * historical TTL, zero requests while fresh) and live-merges the shared
 * order store maintained by the centralized watcher, so new orders and
 * status changes appear without any page polling of its own.
 */
export default function PlatformOrdersPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [selectedStoreId, setSelectedStoreId] = useState<string>('all');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const ordersQ = useSwrQuery<PlatformOrder[]>(
    cacheKeys.recentOrders(1000),
    () => adminQueries.recentOrders(1000),
    { ttlMs: TTL.historicalOrders },
  );
  const loading = ordersQ.isLoading;
  const storeState = useSyncExternalStore(subscribeOrderStore, getOrderStoreState, getOrderStoreState);

  // Local live-merge of watcher data into the cached sample.
  const orders = useMemo(() => {
    const base = ordersQ.data ?? [];
    const seen = new Set(base.map((order) => order.id));
    const extras = storeState.orders.filter((order) => !seen.has(order.id));
    const patch = new Map(storeState.orders.map((order) => [order.id, order]));
    const merged = base.map((order) => patch.get(order.id) ?? order);
    if (extras.length === 0 && merged.length === base.length) return base;
    return [...merged, ...extras].sort((a, b) => {
      const aAt = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
      const bAt = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
      if (Number.isFinite(aAt) && Number.isFinite(bAt) && aAt !== bAt) return bAt - aAt;
      return 0;
    }).slice(0, 1000);
  }, [ordersQ.data, storeState]);

  const refresh = useCallback(async () => {
    try {
      await ordersQ.refresh();
    } catch {
      toast(t('admin.loadError'), 'error');
    }
  }, [ordersQ, toast, t]);

  const storeSales = useMemo(() => summarizeStoreSales(orders), [orders]);
  const storeNameOf = useCallback(
    (order: PlatformOrder) =>
      (locale === 'ar' ? order.storeNameAr || order.storeNameEn : order.storeNameEn || order.storeNameAr) ?? '—',
    [locale],
  );

  const storeOrders = useMemo(
    () => (selectedStoreId === 'all' ? orders : orders.filter((order) => order.storeId === selectedStoreId)),
    [orders, selectedStoreId],
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return storeOrders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (!needle) return true;
      return [order.customerName, order.customerPhone, storeNameOf(order)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [storeOrders, statusFilter, search, storeNameOf]);

  const selectedOrder = useMemo(
    () => visible.find((order) => order.id === selectedOrderId) ?? visible[0] ?? null,
    [visible, selectedOrderId],
  );

  const downloadReport = async () => {
    try {
      const { downloadOrdersExcel } = await import('../domain/ordersExcel');
      await downloadOrdersExcel({ orders: visible, generatedAt: new Date() });
    } catch {
      toast(t('admin.orders.exportError'), 'error');
    }
  };

  const [driverPick, setDriverPick] = useState<{ order: PlatformOrder; next: PlatformOrder['status'] } | null>(null);
  const [drivers, setDrivers] = useState<NamedEntry[]>([]);
  const [driversLoading, setDriversLoading] = useState(false);
  const [pickedDriverId, setPickedDriverId] = useState<string>('');

  const doMove = async (order: PlatformOrder, next: PlatformOrder['status'], driverId?: string) => {
    setBusyId(order.id);
    try {
      await updatePlatformOrderStatus(order, next, driverId);
      toast(t('admin.orders.updated'), 'success');
      const picked = driverId ? drivers.find((driver) => driver.id === driverId) : undefined;
      const updated: PlatformOrder = {
        ...order,
        status: next,
        ...(driverId
          ? { deliveryDriverId: driverId, driverName: picked?.name ?? order.driverName }
          : {}),
      };
      // Publish into the shared store — every view/tab (and the derived
      // list below) reflects the move immediately, with no page refetch.
      platformOrderStore.applyEvents([{ kind: 'status', order: updated, previousStatus: order.status }]);
    } catch {
      toast(t('admin.orders.actionError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const move = async (order: PlatformOrder, next: PlatformOrder['status']) => {
    // Accepting (or marking ready) a delivery order requires an assigned
    // driver — the backend 400s otherwise. Ask for one first.
    const needsDriver =
      order.orderType === 'delivery' &&
      (next === 'confirmed' || next === 'ready') &&
      !order.deliveryDriverId &&
      order.storeId;
    if (!needsDriver) {
      await doMove(order, next);
      return;
    }
    setDriverPick({ order, next });
    setPickedDriverId('');
    setDrivers([]);
    setDriversLoading(true);
    try {
      const rows = await getStoreResource(order.storeId as string, 'drivers');
      setDrivers(rows.filter((driver) => driver.isActive));
    } catch {
      toast(t('admin.loadError'), 'error');
    } finally {
      setDriversLoading(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.orders.title')}
        description={t('admin.orders.subtitle')}
        actions={
          <>
            <Button
              variant="secondary"
              loading={loading}
              icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void refresh()}
            >
              {t('orders.refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Download size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void downloadReport()}
            >
              {t('admin.orders.export')}
            </Button>
          </>
        }
      />

      <p className={styles.banner} role="note">
        <ShoppingBag size={15} strokeWidth={1.9} aria-hidden="true" />
        {t('admin.kpiOrdersSample', { count: formatNumber(orders.length, locale) })}
      </p>

      {(storeState.degraded || storeState.unresolved.size > 0) && (
        <p className={styles.banner} role="alert" style={{ color: 'var(--warning)' }}>
          <AlertTriangle size={15} strokeWidth={1.9} aria-hidden="true" />
          {storeState.degraded
            ? t('platform.degraded.body', { reason: storeState.degraded.reason })
            : t('platform.unresolved.body')}
          {storeState.unresolved.size > 0 && (
            <> · {t('platform.unresolved.title', { count: formatNumber(storeState.unresolved.size, locale) })}</>
          )}
        </p>
      )}

      <div className={styles.ordersLayout}>
        {/* ---- Restaurant rail ---- */}
        <nav className={styles.storeRail} aria-label={t('admin.orders.store')}>
          <button
            type="button"
            className={`${styles.railItem} ${selectedStoreId === 'all' ? styles.railItemActive : ''}`}
            onClick={() => setSelectedStoreId('all')}
          >
            <span className={styles.listMain}>
              <span className={styles.listTitle}>{t('admin.orders.allStores')}</span>
              <span className={styles.listMeta}>
                {formatNumber(orders.length, locale)} {t('admin.orders.storeOrders')}
              </span>
            </span>
          </button>
          {storeSales.map((row) => (
            <button
              key={row.storeId}
              type="button"
              className={`${styles.railItem} ${selectedStoreId === row.storeId ? styles.railItemActive : ''}`}
              onClick={() => setSelectedStoreId(row.storeId)}
            >
              <span className={styles.listMain}>
                <span className={styles.listTitle}>
                  {(locale === 'ar' ? row.storeNameAr || row.storeNameEn : row.storeNameEn || row.storeNameAr) ?? row.storeId}
                </span>
                <span className={styles.listMeta}>
                  {formatNumber(row.ordersCount, locale)} {t('admin.orders.storeOrders')} ·{' '}
                  {formatCurrency(row.revenue, locale)}
                </span>
              </span>
            </button>
          ))}
        </nav>

        {/* ---- Orders of the selected restaurant ---- */}
        <div>
          <div className={styles.toolbar}>
            <span className={styles.searchWrap}>
              <SearchBox
                value={search}
                onChange={setSearch}
                placeholder={t('admin.orders.search')}
                ariaLabel={t('admin.orders.search')}
              />
            </span>
          </div>
          <div className={styles.toolbar}>
            <SegmentedControl
              size="sm"
              ariaLabel={t('admin.orders.status')}
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: t('admin.orders.filterStatus') },
                ...ORDER_STATUSES.map((status) => ({
                  value: status as string,
                  label: t(orderStatusMeta[status].labelKey),
                })),
              ]}
            />
          </div>

          {!loading && visible.length === 0 ? (
            <EmptyState
              icon={<ShoppingBag size={22} aria-hidden="true" />}
              title={selectedStoreId === 'all' ? t('admin.orders.empty') : t('admin.orders.noStoreOrders')}
              body=""
            />
          ) : (
            <ul className={styles.list}>
              {visible.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    className={`${styles.orderRow} ${selectedOrder?.id === order.id ? styles.orderRowActive : ''}`}
                    onClick={() => setSelectedOrderId(order.id)}
                  >
                    <Avatar name={order.customerName || '?'} tone={0} size="sm" />
                    <span className={styles.listMain}>
                      <span className={styles.listTitle}>
                        {order.customerName || t('orders.unknownCustomer')}
                        <span className={styles.customerHistoryBadge} data-returning={hasEarlierCompletedOrder(order, orders)}>
                          {t(hasEarlierCompletedOrder(order, orders) ? 'admin.customerReturning' : 'admin.customerNew')}
                        </span>
                        {selectedStoreId === 'all' ? ` · ${storeNameOf(order)}` : ''}
                      </span>
                      <span className={styles.listMeta}>
                        {order.createdAt ? formatShortDate(order.createdAt, locale) : ''}
                        {` · ${formatNumber(order.itemsCount, locale)} ${t('admin.orders.items')}`}
                      </span>
                    </span>
                    <span className={styles.amount}>{formatCurrency(order.total, locale)}</span>
                    <StatusBadge meta={orderStatusMeta[order.status]} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* ---- Detail pane ---- */}
        <div className={styles.orderDetail}>
          {selectedOrder ? (
            <SectionCard title={t('admin.orders.details')} subtitle={storeNameOf(selectedOrder)}>
              <div className={styles.listMain}>
                <span className={styles.listTitle}>
                  {selectedOrder.customerName || t('orders.unknownCustomer')}{' '}
                  <span className={styles.customerHistoryBadge} data-returning={hasEarlierCompletedOrder(selectedOrder, orders)}>
                    {t(hasEarlierCompletedOrder(selectedOrder, orders) ? 'admin.customerReturning' : 'admin.customerNew')}
                  </span>
                </span>
                <span className={styles.listMeta}>
                  {selectedOrder.customerPhone ? (
                    <a href={`tel:${selectedOrder.customerPhone}`}>{selectedOrder.customerPhone}</a>
                  ) : (
                    '—'
                  )}
                  {selectedOrder.createdAt ? ` · ${formatShortDate(selectedOrder.createdAt, locale)}` : ''}
                </span>
              </div>
              <p>
                <StatusBadge meta={orderStatusMeta[selectedOrder.status]} />
              </p>

              {selectedOrder.lines.length > 0 && (
                <>
                  <h3 className={styles.detailHeading}>{t('admin.orders.items')}</h3>
                  <ul className={styles.list}>
                    {selectedOrder.lines.map((line, index) => (
                      <li className={styles.listItem} key={`${line.nameEn ?? line.nameAr ?? 'item'}-${index}`}>
                        <span className={styles.listMain}>
                          <span className={styles.listTitle}>
                            {itemSalesName({ nameAr: line.nameAr, nameEn: line.nameEn, quantity: line.quantity, revenue: 0, ordersCount: 0 }, locale)}
                          </span>
                          <span className={styles.listMeta}>
                            ×{formatNumber(line.quantity, locale)}
                            {line.unitPrice !== null ? ` · ${formatCurrency(line.unitPrice, locale)}` : ''}
                          </span>
                        </span>
                        <span className={styles.amount}>
                          {line.lineTotal !== null
                            ? formatCurrency(line.lineTotal, locale)
                            : line.unitPrice !== null
                              ? formatCurrency(line.unitPrice * line.quantity, locale)
                              : '—'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <dl className={styles.kvList}>
                {selectedOrder.subtotal !== null && (
                  <div>
                    <dt>{t('admin.orders.subtotal')}</dt>
                    <dd>{formatCurrency(selectedOrder.subtotal, locale)}</dd>
                  </div>
                )}
                {selectedOrder.deliveryFee !== null && (
                  <div>
                    <dt>{t('admin.orders.deliveryFee')}</dt>
                    <dd>{formatCurrency(selectedOrder.deliveryFee, locale)}</dd>
                  </div>
                )}
                {selectedOrder.serviceFee !== null && selectedOrder.serviceFee > 0 && (
                  <div>
                    <dt>{t('orders.serviceFee')}</dt>
                    <dd>{formatCurrency(selectedOrder.serviceFee, locale)}</dd>
                  </div>
                )}
                {selectedOrder.discount !== null && selectedOrder.discount > 0 && (
                  <div>
                    <dt>{t('orders.discount')}</dt>
                    <dd>−{formatCurrency(selectedOrder.discount, locale)}</dd>
                  </div>
                )}
                <div>
                  <dt>{t('admin.orders.total')}</dt>
                  <dd>{formatCurrency(selectedOrder.total, locale)}</dd>
                </div>
                {selectedOrder.commissionAmount !== null && (
                  <div>
                    <dt>{t('admin.orders.commission')}</dt>
                    <dd>{formatCurrency(selectedOrder.commissionAmount, locale)}</dd>
                  </div>
                )}
                {selectedOrder.tableName && (
                  <div>
                    <dt>{t('admin.orders.table')}</dt>
                    <dd>{selectedOrder.tableName}</dd>
                  </div>
                )}
                {selectedOrder.driverName && (
                  <div>
                    <dt>{t('admin.orders.driver')}</dt>
                    <dd>{selectedOrder.driverName}</dd>
                  </div>
                )}
                {selectedOrder.notes && (
                  <div>
                    <dt>{t('admin.orders.notes')}</dt>
                    <dd>{selectedOrder.notes}</dd>
                  </div>
                )}
              </dl>

              <div className={styles.dialogActions}>
                {getNextOrderStatus(selectedOrder.status, selectedOrder.orderType) && (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={busyId === selectedOrder.id}
                    onClick={() =>
                      void move(selectedOrder, getNextOrderStatus(selectedOrder.status, selectedOrder.orderType)!)
                    }
                  >
                    {t('admin.orders.next')}:{' '}
                    {t(orderStatusMeta[getNextOrderStatus(selectedOrder.status, selectedOrder.orderType)!].labelKey)}
                  </Button>
                )}
                {allowedOwnerStatuses(selectedOrder.status, selectedOrder.orderType).includes('cancelled') && (
                  <Button
                    variant="danger"
                    size="sm"
                    loading={busyId === selectedOrder.id}
                    onClick={() => void move(selectedOrder, 'cancelled')}
                  >
                    {t('admin.orders.cancel')}
                  </Button>
                )}
              </div>
            </SectionCard>
          ) : (
            <EmptyState
              icon={<Building2 size={22} aria-hidden="true" />}
              title={t('admin.orders.selectStore')}
              body=""
            />
          )}
        </div>
      </div>

      <Dialog
        open={driverPick !== null}
        onClose={() => setDriverPick(null)}
        title={t('admin.orders.pickDriver')}
        description={t('admin.orders.pickDriverSub')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDriverPick(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!pickedDriverId}
              loading={driverPick !== null && busyId === driverPick.order.id}
              onClick={() => {
                if (!driverPick || !pickedDriverId) return;
                const target = driverPick;
                setDriverPick(null);
                void doMove(target.order, target.next, pickedDriverId);
              }}
            >
              {t('admin.orders.assignDriver')}
            </Button>
          </>
        }
      >
        {driversLoading ? (
          <p>{t('common.loading')}</p>
        ) : drivers.length === 0 ? (
          <EmptyState
            icon={<Building2 size={22} aria-hidden="true" />}
            title={t('admin.orders.noDrivers')}
            body=""
          />
        ) : (
          <div role="radiogroup" aria-label={t('admin.orders.pickDriver')}>
            {drivers.map((driver) => (
              <label key={driver.id} className={styles.listItem}>
                <input
                  type="radio"
                  name="platform-order-driver"
                  value={driver.id}
                  checked={pickedDriverId === driver.id}
                  onChange={() => setPickedDriverId(driver.id)}
                />
                <span className={styles.listMain}>
                  <span className={styles.listTitle}>{driver.name ?? '—'}</span>
                  {driver.detail && <span>{driver.detail}</span>}
                </span>
              </label>
            ))}
          </div>
        )}
      </Dialog>
    </div>
  );
}
