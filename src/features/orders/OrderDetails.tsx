import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Bike,
  Check,
  Clock3,
  CreditCard,
  MapPin,
  NotebookPen,
  Phone,
  Play,
  Printer,
  Receipt,
  Timer,
  TriangleAlert,
  User,
  UtensilsCrossed,
} from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { localeTag } from '../../i18n/locale';
import { formatCurrency, formatRelativeMinutes } from '../../lib/format';
import { orderStatusMeta } from '../../lib/status';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Badge, StatusBadge } from '../../components/ui/Primitives';
import { Select } from '../../components/ui/Field';
import { getDeliveryDrivers } from '../deliveryDrivers/api/deliveryDriver.api';
import { parseMotorcyclePlate } from '../deliveryDrivers/domain/motorcyclePlate';
import { DeliveryDriverVisual } from '../deliveryDrivers/ui/DeliveryDriverVisual';
import { EgyptianMotoPlate } from '../deliveryDrivers/ui/EgyptianMotoPlate';
import { getTables, setTableActive } from '../tables/api/table.api';
import { formatCountdown, remainingMs } from '../tables/domain/tableTimer';
import { useTableTimers } from '../tables/ui/useTableTimers';
import type { TableData } from '../tables/api/table.types';
import { TableVisual } from '../tables/ui/TableVisual';
import type { DeliveryDriverData } from '../deliveryDrivers/api/deliveryDriver.types';
import { useStore } from '../store/session/context';
import { useToast } from '../../components/feedback/ToastContext';
import { orderLineName, searchDisplayId, orderMinutesAgo, type Order } from './domain/order';
import {
  ORDER_STATUS_FLOW,
  allowedOwnerStatuses,
  canAssignDeliveryDriver,
  canUpdateOrderStatus,
  getNextOrderStatus,
  type OrderStatus,
} from './domain/orderStatus';
import { OrderInvoice, OrderReceipt } from './OrderInvoice';
import { getMenuItemImageMap } from './api/orderItemImages';
import { resolveAssetUrl } from '../../lib/api/media';
import { printOrderElement } from './printOrder';
import { OrderLocation } from './OrderLocation';
import styles from './OrderDrawer.module.css';

export interface OrderDetailsProps {
  order: Order;
  updating?: boolean;
  previewMinutesAgo?: number;
  /** Render a back/close affordance (full-page presentation on small screens). */
  onClose?: () => void;
  onUpdateStatus?: (
    id: string,
    status: OrderStatus,
    driver?: DeliveryDriverData,
  ) => Promise<boolean>;
  onAssignDriver?: (id: string, driver: DeliveryDriverData) => Promise<boolean>;
}

const ORDER_TYPE_LABEL_KEY: Record<Order['orderType'], 'orders.typeDelivery' | 'orders.typePickup' | 'orders.typeDineIn'> = {
  delivery: 'orders.typeDelivery',
  pickup: 'orders.typePickup',
  dine_in: 'orders.typeDineIn',
};

const ORDER_TYPE_TONE: Record<Order['orderType'], 'primary' | 'accent' | 'info'> = {
  delivery: 'primary',
  pickup: 'accent',
  dine_in: 'info',
};

function timelineSteps(order: Order): OrderStatus[] {
  return order.orderType === 'delivery'
    ? [...ORDER_STATUS_FLOW]
    : ORDER_STATUS_FLOW.filter((step) => step !== 'on_the_way');
}

/**
 * Full order details panel: customer identity/phone/address, ordered items,
 * a modern horizontal status timeline with circular step markers, and —
 * for Ready delivery orders — assignment of one of the restaurant's own
 * delivery drivers. Rendered inline (split view on desktop, full page on
 * small screens), never as a side drawer.
 */
export function OrderDetailsPanel({
  order,
  updating = false,
  previewMinutesAgo,
  onClose,
  onUpdateStatus,
  onAssignDriver,
}: OrderDetailsProps) {
  const { t, locale } = useI18n();
  const { scope } = useStore();
  const receipt = useRef<HTMLDivElement>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<OrderStatus>(order.status);

  const [orderTable, setOrderTable] = useState<TableData | null>(null);
  const [itemImages, setItemImages] = useState<Map<string, string>>(new Map());

  const { toast } = useToast();
  const tableTimers = useTableTimers(scope?.storeId);
  const [timerMinutes, setTimerMinutes] = useState(30);

  const [drivers, setDrivers] = useState<DeliveryDriverData[] | null>(null);
  const [driversError, setDriversError] = useState(false);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');

  const orderId = order.id;
  const orderStatus = order.status;
  const assignable = canAssignDeliveryDriver(order.status, order.orderType) && !order.deliveryDriverId;
  // Verified backend rule: a delivery order cannot be accepted
  // (Pending -> Confirmed) without a deliveryDriverId in the same request,
  // so the driver picker is already required while the order is Pending.
  const awaitingConfirmDriver =
    order.orderType === 'delivery' && order.status === 'pending' && !order.deliveryDriverId;
  const showDriverPicker = Boolean(
    (assignable && onAssignDriver) || (awaitingConfirmDriver && onUpdateStatus),
  );

  useEffect(() => {
    setSelectedStatus(orderStatus);
  }, [orderId, orderStatus]);

  useEffect(() => {
    setInvoiceOpen(false);
    setSelectedDriverId('');
  }, [orderId]);

  useEffect(() => {
    if (!showDriverPicker || !scope) {
      return;
    }
    let active = true;
    setDrivers(null);
    setDriversError(false);
    getDeliveryDrivers(scope)
      .then((list) => {
        if (active) setDrivers(list);
      })
      .catch(() => {
        if (active) setDriversError(true);
      });
    return () => {
      active = false;
    };
  }, [showDriverPicker, scope, orderId]);

  const needsItemImages = order.lines.some((line) => !line.imageUrl && line.menuItemId);
  useEffect(() => {
    if (!needsItemImages || !scope) return;
    let active = true;
    getMenuItemImageMap(scope)
      .then((map) => {
        if (active) setItemImages(map);
      })
      .catch(() => {
        // Photos are a cashier convenience — text details still render.
      });
    return () => {
      active = false;
    };
  }, [needsItemImages, scope, orderId]);

  const tableId = order.tableId;
  useEffect(() => {
    if (!tableId || !scope) {
      setOrderTable(null);
      return;
    }
    let active = true;
    getTables(scope)
      .then((tables) => {
        if (active) setOrderTable(tables.find((table) => table.id === tableId) ?? null);
      })
      .catch(() => {
        if (active) setOrderTable(null);
      });
    return () => {
      active = false;
    };
  }, [tableId, scope]);

  const minutesAgo = previewMinutesAgo ?? orderMinutesAgo(order);
  const createdLabel = order.createdAt && Number.isFinite(Date.parse(order.createdAt))
    ? new Intl.DateTimeFormat(localeTag(locale), {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(order.createdAt))
    : null;
  const nextStatus = getNextOrderStatus(order.status, order.orderType);
  const canUpdate = canUpdateOrderStatus(order.status);
  const steps = timelineSteps(order);
  const currentStepIndex = steps.indexOf(order.status);
  const needsDriverBeforeDispatch =
    nextStatus === 'on_the_way' && !order.deliveryDriverId;
  const needsDriverForConfirm = awaitingConfirmDriver && nextStatus === 'confirmed';
  const selectedDriver = drivers?.find((driver) => driver.id === selectedDriverId) ?? null;

  return (
    <section className={styles.detailsPanel} aria-label={t('orders.drawerTitle')}>
      {onClose && (
        <div className={styles.detailsBackRow}>
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowLeft className="icon-directional" size={15} strokeWidth={1.9} aria-hidden="true" />}
            onClick={onClose}
          >
            {t('orders.backToOrders')}
          </Button>
        </div>
      )}

      <div className={styles.detailsActions}>
        <Button
          icon={<Printer size={16} aria-hidden="true" />}
          onClick={() => {
            if (receipt.current) printOrderElement(receipt.current, 'ticket');
          }}
        >
          {t('orders.print')}
        </Button>
        <Button
          variant="secondary"
          icon={<Receipt size={16} aria-hidden="true" />}
          onClick={() => setInvoiceOpen(true)}
        >
          {t('orders.invoice')}
        </Button>
        {onUpdateStatus && nextStatus && (
          <Button
            size="sm"
            loading={updating}
            disabled={needsDriverBeforeDispatch || needsDriverForConfirm}
            title={
              needsDriverForConfirm
                ? t('orders.driverBeforeConfirm')
                : needsDriverBeforeDispatch
                  ? t('orders.driverBeforeDispatch')
                  : undefined
            }
            icon={<Check size={14} strokeWidth={2} aria-hidden="true" />}
            onClick={() => void onUpdateStatus(order.id, nextStatus)}
          >
            {t('orders.advanceTo', { status: t(orderStatusMeta[nextStatus].labelKey) })}
          </Button>
        )}
        {onUpdateStatus && canUpdate && order.status !== 'on_the_way' && (
          <Button
            variant="danger"
            size="sm"
            disabled={updating}
            icon={<Ban size={14} strokeWidth={2} aria-hidden="true" />}
            onClick={() => setConfirmCancelOpen(true)}
          >
            {t('orders.cancelOrder')}
          </Button>
        )}
      </div>
      <div hidden ref={receipt}>
        <OrderReceipt order={order} variant="ticket" />
      </div>
      {invoiceOpen && <OrderInvoice order={order} onClose={() => setInvoiceOpen(false)} />}
      <Dialog
        open={confirmCancelOpen}
        onClose={() => setConfirmCancelOpen(false)}
        title={t('orders.cancelConfirmTitle')}
        description={t('orders.cancelConfirmBody')}
        closeLabel={t('orders.keepOrder')}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmCancelOpen(false)}>
              {t('orders.keepOrder')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={updating}
              icon={<Ban size={14} strokeWidth={2} aria-hidden="true" />}
              onClick={() => {
                setConfirmCancelOpen(false);
                void onUpdateStatus?.(order.id, 'cancelled');
              }}
            >
              {t('orders.cancelConfirmAction')}
            </Button>
          </>
        }
      >
        <p>
          {searchDisplayId(order)} · {order.customerName} · {formatCurrency(order.total, locale)}
        </p>
      </Dialog>

      <div className={styles.orderHead}>
        <div>
          <p className={styles.orderId}>
            <span className={styles.orderIdLabel}>{t('orders.orderId')}</span>
            <span className="force-ltr">{searchDisplayId(order)}</span>
          </p>
          <p className={styles.orderTime}>
            <Clock3 size={12} strokeWidth={1.8} aria-hidden="true" />
            {minutesAgo !== null
              ? formatRelativeMinutes(minutesAgo, locale)
              : (createdLabel ?? '—')}
          </p>
          {createdLabel && minutesAgo !== null && (
            <p className={styles.orderTime}>{createdLabel}</p>
          )}
        </div>
        <div className={styles.headBadges}>
          <Badge tone={ORDER_TYPE_TONE[order.orderType]}>
            {t(ORDER_TYPE_LABEL_KEY[order.orderType])}
          </Badge>
          <StatusBadge meta={orderStatusMeta[order.status]} />
        </div>
      </div>

      {order.deliveryDriver && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('orders.driverTitle')}</h3>
          <div className={styles.assignedDriver}>
            <span className={styles.partyIcon} aria-hidden="true">
              <Bike size={16} strokeWidth={1.8} />
            </span>
            <div className={styles.assignedCopy}>
              <span className={styles.assignedName} dir="auto">
                {order.deliveryDriver.name || t('orders.driverAssigned')}
              </span>
              <span className={styles.assignedMeta}>
                {order.deliveryDriver.phoneNumber && (
                  <a
                    className={styles.phoneLink}
                    href={`tel:${order.deliveryDriver.phoneNumber.replace(/[^+\d]/g, '')}`}
                    aria-label={t('orders.callDriver')}
                  >
                    <Phone size={12} strokeWidth={1.8} aria-hidden="true" />{' '}
                    <bdi>{order.deliveryDriver.phoneNumber}</bdi>
                  </a>
                )}
                {order.deliveryDriver.motorcycleNumber && (
                  <span>
                    {t('orders.driverMotorcycle')} ·{' '}
                    <bdi>{order.deliveryDriver.motorcycleNumber}</bdi>
                  </span>
                )}
              </span>
            </div>
            <Badge tone="success">{t('orders.driverAssigned')}</Badge>
          </div>
        </section>
      )}

      {showDriverPicker && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('orders.driverAssignTitle')}</h3>
          <p className={styles.driverNote}>
            {awaitingConfirmDriver ? t('orders.driverRequiredOnAccept') : t('orders.driverAssignNote')}
          </p>
          {driversError ? (
            <p className={styles.driverError} role="alert">
              {t('orders.driverLoadError')}
            </p>
          ) : drivers === null ? (
            <p className={styles.driverNote} aria-busy="true">
              {t('orders.driverLoading')}
            </p>
          ) : drivers.length === 0 ? (
            <p className={styles.driverNote}>{t('orders.driverNone')}</p>
          ) : (
            <>
              <div className={styles.driverBoard} role="radiogroup" aria-label={t('orders.driverSelect')}>
                {drivers.map((driver) => (
                  <button
                    key={driver.id}
                    type="button"
                    role="radio"
                    aria-checked={selectedDriverId === driver.id}
                    disabled={!driver.isActive || updating}
                    className={styles.driverOption}
                    data-selected={selectedDriverId === driver.id || undefined}
                    onClick={() => setSelectedDriverId(driver.id)}
                  >
                    <span className={styles.driverCardVisuals} aria-hidden="true">
                      <DeliveryDriverVisual isActive={driver.isActive} size="sm" />
                      {(() => {
                        const plate = parseMotorcyclePlate(driver.motorcycleNumber);
                        return (
                          <EgyptianMotoPlate
                            letters={plate.letters}
                            numbers={plate.numbers}
                            isActive={driver.isActive}
                            size="sm"
                          />
                        );
                      })()}
                    </span>
                    <span className={styles.assignedCopy}>
                      <span className={styles.assignedName} dir="auto">
                        {driver.name}
                      </span>
                      <span className={styles.assignedMeta}>
                        {driver.phoneNumber && <bdi>{driver.phoneNumber}</bdi>}
                      </span>
                    </span>
                    <Badge tone={driver.isActive ? 'success' : 'neutral'}>
                      {driver.isActive ? t('orders.driverActive') : t('orders.driverInactive')}
                    </Badge>
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                loading={updating}
                disabled={!selectedDriver}
                icon={<Bike size={15} strokeWidth={1.9} aria-hidden="true" />}
                onClick={() => {
                  if (!selectedDriver) return;
                  if (awaitingConfirmDriver && onUpdateStatus) {
                    // Accept + assign atomically: { status: 1, deliveryDriverId }.
                    void onUpdateStatus(order.id, 'confirmed', selectedDriver);
                  } else if (onAssignDriver) {
                    void onAssignDriver(order.id, selectedDriver);
                  }
                }}
              >
                {awaitingConfirmDriver ? t('orders.confirmWithDriver') : t('orders.driverAssign')}
              </Button>
            </>
          )}
        </section>
      )}

      {(order.tableId || order.tableName) && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('orders.tableTitle')}</h3>
          <div className={styles.tableCard}>
            <div className={styles.tableVisualWrap}>
              <TableVisual
                capacity={orderTable?.capacity ?? 2}
                isActive={orderTable?.isActive ?? true}
                size="md"
              />
            </div>
            <dl className={styles.tableFacts}>
              <div>
                <dt>{t('orders.table')}</dt>
                <dd dir="auto">{orderTable?.name || order.tableName || '—'}</dd>
              </div>
              {orderTable && (
                <div>
                  <dt>{t('tables.capacityLabel')}</dt>
                  <dd>{t('tables.seatsCount', { count: orderTable.capacity })}</dd>
                </div>
              )}
              {orderTable && (
                <div>
                  <dt>{t('tables.statusLabel')}</dt>
                  <dd>
                    <Badge tone={orderTable.isActive ? 'success' : 'warning'} dot>
                      {orderTable.isActive ? t('tables.statusActive') : t('tables.statusInactive')}
                    </Badge>
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {order.orderType === 'dine_in' && order.tableId && scope && (
            <div className={styles.tableTimer}>
              {(() => {
                const activeTimer = tableTimers.timerFor(order.tableId!);
                if (activeTimer) {
                  const remaining = remainingMs(activeTimer, tableTimers.now);
                  const progress = Math.min(
                    100,
                    Math.round((remaining / (activeTimer.durationMinutes * 60_000)) * 100),
                  );
                  return (
                    <>
                      <div className={styles.timerHead}>
                        <span className={styles.timerLabel}>
                          <Timer size={14} strokeWidth={1.9} aria-hidden="true" />
                          {t('tables.timerCounting')}
                        </span>
                        <span className={styles.timerCountdown} dir="ltr">
                          {formatCountdown(remaining)}
                        </span>
                      </div>
                      <div className={styles.timerTrack}>
                        <span className={styles.timerFill} style={{ width: `${progress}%` }} />
                      </div>
                      <p className={styles.timerHint}>{t('tables.timerAutoNote')}</p>
                      <div className={styles.timerActions}>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => tableTimers.extendTimer(order.tableId!, 15)}
                        >
                          {t('tables.timerExtend')}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            void (async () => {
                              try {
                                await setTableActive(scope, order.tableId!, true);
                                tableTimers.cancelTimer(order.tableId!);
                                setOrderTable((current) =>
                                  current ? { ...current, isActive: true } : current,
                                );
                                toast(t('tables.timerReleased'), 'success');
                              } catch {
                                toast(t('tables.timerReleaseError'), 'error');
                              }
                            })();
                          }}
                        >
                          {t('tables.timerReleaseNow')}
                        </Button>
                      </div>
                    </>
                  );
                }
                if (order.status === 'delivered') {
                  return (
                    <>
                      <span className={styles.timerLabel}>
                        <Timer size={14} strokeWidth={1.9} aria-hidden="true" />
                        {t('tables.timerSet')}
                      </span>
                      <div className={styles.timerPresets} role="radiogroup" aria-label={t('tables.timerSet')}>
                        {[15, 30, 45, 60, 90, 120].map((minutes) => (
                          <button
                            key={minutes}
                            type="button"
                            role="radio"
                            aria-checked={timerMinutes === minutes}
                            className={styles.timerPreset}
                            data-active={timerMinutes === minutes || undefined}
                            onClick={() => setTimerMinutes(minutes)}
                          >
                            {minutes === 120
                              ? t('tables.timerTwoHours')
                              : t('tables.timerMinutes', { count: minutes })}
                          </button>
                        ))}
                      </div>
                      <p className={styles.timerHint}>{t('tables.timerAutoNote')}</p>
                      <Button
                        size="sm"
                        icon={<Play size={14} strokeWidth={2} aria-hidden="true" />}
                        onClick={() => {
                          void (async () => {
                            try {
                              await setTableActive(scope, order.tableId!, false);
                              setOrderTable((current) =>
                                current ? { ...current, isActive: false } : current,
                              );
                            } catch {
                              // Table may already be inactive — start anyway.
                            }
                            tableTimers.startTimer(order.tableId!, order.id, timerMinutes);
                            toast(t('tables.timerStarted'), 'success');
                          })();
                        }}
                      >
                        {t('tables.timerStart')}
                      </Button>
                    </>
                  );
                }
                return <p className={styles.timerHint}>{t('tables.timerHint')}</p>;
              })()}
            </div>
          )}
        </section>
      )}

      <section className={styles.customerInformation}>
        <strong>{order.customerName || t('orders.unknownCustomer')}</strong>
        <p>
          {t('orders.phone')} ·{' '}
          {order.customerPhone ? (
            <a
              className={styles.phoneLink}
              href={`tel:${order.customerPhone.replace(/[^+\d]/g, '')}`}
              aria-label={t('orders.callCustomer')}
            >
              <Phone size={13} strokeWidth={1.9} aria-hidden="true" />
              <bdi>{order.customerPhone}</bdi>
            </a>
          ) : (
            <bdi>{t('orders.unavailable')}</bdi>
          )}
        </p>
        <p>
          {t('orders.deliveryAddress')} ·{' '}
          {order.address || t('orders.addressUnavailableNote')}
        </p>
        {order.paymentMethod && (
          <p>
            {t('orders.paymentMethod')} · {order.paymentMethod}
          </p>
        )}
      </section>
      {order.commissionAmount != null && (
        <p>
          {t('orders.commission')}: {formatCurrency(order.commissionAmount, locale)}
        </p>
      )}
      {order.tableName && (
        <p>
          {t('orders.table')}: {order.tableName}
        </p>
      )}

      <div className={styles.parties}>
        <div className={styles.party}>
          <span className={styles.partyIcon} aria-hidden="true">
            <User size={15} strokeWidth={1.8} />
          </span>
          <span>
            <span className={styles.partyLabel}>{t('orders.customerDetails')}</span>
            <span className={styles.partyName}>
              {order.customerName || t('orders.unknownCustomer')}
            </span>
          </span>
        </div>
        <div className={styles.party}>
          <span className={styles.partyIcon} aria-hidden="true">
            <UtensilsCrossed size={15} strokeWidth={1.8} />
          </span>
          <span>
            <span className={styles.partyLabel}>{t('orders.orderType')}</span>
            <span className={styles.partyName}>
              {t(ORDER_TYPE_LABEL_KEY[order.orderType])}
            </span>
          </span>
        </div>
      </div>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('orders.timeline')}</h3>
        <p className={styles.timelineNote}>{t('orders.timelineNote')}</p>
        {order.status === 'cancelled' ? (
          <p className={styles.cancelledBanner} role="status">
            <TriangleAlert size={15} strokeWidth={1.9} aria-hidden="true" />
            {t('orders.cancelledBanner')}
          </p>
        ) : (
          <ol className={styles.hTimeline}>
            {steps.map((step, index) => {
              const done = index < currentStepIndex;
              const current = index === currentStepIndex;
              return (
                <li
                  key={step}
                  className={styles.hStep}
                  data-done={done || undefined}
                  data-current={current || undefined}
                  aria-current={current ? 'step' : undefined}
                >
                  {index > 0 && <span className={styles.hLine} aria-hidden="true" />}
                  <span className={styles.hMarker} aria-hidden="true">
                    {done || current ? (
                      <Check size={13} strokeWidth={3} />
                    ) : (
                      <span className={styles.timelineDot} />
                    )}
                  </span>
                  <span className={styles.hLabel}>
                    {t(orderStatusMeta[step].labelKey)}
                  </span>
                  {index === 0 && createdLabel && (
                    <span className={styles.hTime}>{createdLabel}</span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {order.lines.length > 0 && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>
            {t('orders.requestedTitle')}
            <Badge tone="accent">
              {t('common.items', { count: order.lines.reduce((sum, line) => sum + line.quantity, 0) })}
            </Badge>
          </h3>

          {order.notes && (
            <div className={styles.notesAlert} role="note">
              <NotebookPen size={17} strokeWidth={1.9} aria-hidden="true" />
              <div>
                <strong>{t('orders.notesTitle')}</strong>
                <p dir="auto">{order.notes}</p>
              </div>
            </div>
          )}

          <ul className={styles.bigItemList}>
            {order.lines.map((line, index) => {
              const optionName = line.optionNameAr || line.optionNameEn
                ? locale === 'ar'
                  ? line.optionNameAr || line.optionNameEn
                  : line.optionNameEn || line.optionNameAr
                : null;
              const displayName = orderLineName(line, locale) || '—';
              const photoUrl =
                resolveAssetUrl(line.imageUrl) ??
                (line.menuItemId ? itemImages.get(line.menuItemId.toLowerCase()) : undefined);
              return (
                <li className={styles.bigItem} key={`${line.name}-${index}`}>
                  {photoUrl ? (
                    <img
                      className={styles.itemThumb}
                      src={photoUrl}
                      alt={displayName}
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <span className={styles.itemThumbFallback} aria-hidden="true">
                      {displayName.charAt(0)}
                    </span>
                  )}
                  <div className={styles.itemMain}>
                    <div className={styles.itemHeadRow}>
                      <span className={styles.qtyBadge}>{line.quantity}×</span>
                      <span className={styles.bigItemName} dir="auto">
                        {displayName}
                      </span>
                      <span className={styles.itemPrice}>
                        {line.unitPrice === null
                          ? t('orders.unknownPrice')
                          : formatCurrency(line.quantity * line.unitPrice, locale)}
                      </span>
                    </div>
                    {optionName && (
                      <span className={styles.optionChip}>
                        {t('orders.option')}: {optionName}
                      </span>
                    )}
                    {line.addons && line.addons.length > 0 && (
                      <div className={styles.addonChips}>
                        {line.addons.map((addon, i) => (
                          <span className={styles.addonChip} key={i}>
                            +{' '}
                            {locale === 'ar'
                              ? addon.nameAr || addon.nameEn
                              : addon.nameEn || addon.nameAr}{' '}
                            · {formatCurrency(addon.price, locale)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(order.address || order.paymentMethod || order.notes) && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('orders.customerDetails')}</h3>
          <div className={styles.detailsGrid}>
            {order.address && (
              <div className={styles.detailRow}>
                <MapPin size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>
                  <span className={styles.detailLabel}>{t('orders.deliveryAddress')}</span>
                  <span className={styles.detailValue} dir="auto">
                    {order.address}
                  </span>
                </span>
              </div>
            )}
            {order.paymentMethod && (
              <div className={styles.detailRow}>
                <CreditCard size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>
                  <span className={styles.detailLabel}>{t('orders.paymentMethod')}</span>
                  <span className={styles.detailValue} dir="auto">
                    {order.paymentMethod}
                  </span>
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      <OrderLocation order={order} />

      <section className={styles.summary}>
        <h3 className={styles.sectionTitle}>{t('orders.summary')}</h3>
        <dl className={styles.summaryList}>
          {order.subtotal !== null && (
            <div>
              <dt>{t('orders.subtotal')}</dt>
              <dd>{formatCurrency(order.subtotal, locale)}</dd>
            </div>
          )}
          {order.deliveryFee !== null && (
            <div>
              <dt>{t('orders.deliveryFee')}</dt>
              <dd>{formatCurrency(order.deliveryFee, locale)}</dd>
            </div>
          )}
          {order.serviceFee !== null && (
            <div>
              <dt>{t('orders.serviceFee')}</dt>
              <dd>{formatCurrency(order.serviceFee, locale)}</dd>
            </div>
          )}
          {order.discount !== null && order.discount > 0 && (
            <div className={styles.discount}>
              <dt>{t('orders.discount')}</dt>
              <dd>−{formatCurrency(order.discount, locale)}</dd>
            </div>
          )}
          <div className={styles.totalRow}>
            <dt>{t('orders.total')}</dt>
            <dd>{formatCurrency(order.total, locale)}</dd>
          </div>
        </dl>
      </section>

      {onUpdateStatus && canUpdate && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('orders.updateStatusTitle')}</h3>
          {needsDriverBeforeDispatch && (
            <p className={styles.driverNote}>{t('orders.driverBeforeDispatch')}</p>
          )}
          <div className={styles.statusActions}>
            <Select
              label={t('orders.updateStatusLabel')}
              hideLabel
              value={selectedStatus}
              disabled={updating}
              onChange={(event) => setSelectedStatus(event.target.value as OrderStatus)}
              options={[order.status, ...allowedOwnerStatuses(order.status, order.orderType)].map(
                (status) => ({
                  value: status,
                  label: t(orderStatusMeta[status].labelKey),
                }),
              )}
              containerClassName={styles.statusSelect}
            />
            <Button
              variant="secondary"
              size="sm"
              loading={updating}
              disabled={
                selectedStatus === order.status ||
                (selectedStatus === 'on_the_way' && !order.deliveryDriverId) ||
                (selectedStatus === 'confirmed' &&
                  order.orderType === 'delivery' &&
                  !order.deliveryDriverId)
              }
              onClick={() => void onUpdateStatus(order.id, selectedStatus)}
            >
              {t('orders.applyStatus')}
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
