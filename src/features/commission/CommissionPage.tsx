import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Armchair,
  Bike,
  Info,
  PackageCheck,
  RefreshCw,
  ShoppingBag,
  Smartphone,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { formatCurrency, formatNumber, formatPercent } from '../../lib/format';
import { orderStatusMeta } from '../../lib/status';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Badge, StatusBadge } from '../../components/ui/Primitives';
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel';
import { getOrders } from '../orders/api/order.api';
import { searchDisplayId, sortOrdersNewestFirst, type Order } from '../orders/domain/order';
import { ORDER_STATUSES, type OrderType } from '../orders/domain/orderStatus';
import { getStoreName } from '../store/domain/store';
import { useStore } from '../store/session/context';
import { getMyCommissionSummary } from './api/commission.api';
import { calculateCommissionStats, type CommissionSummary } from './domain/commission';
import styles from './CommissionPage.module.css';

const ORDERS_PAGE_SIZE = 100;
const MAX_PAGES = 50;

async function fetchAllOrders(
  scope: Parameters<typeof getOrders>[0],
  signal?: AbortSignal,
): Promise<Order[]> {
  const all: Order[] = [];
  let pageNumber = 1;
  let totalPages = 1;
  do {
    const page = await getOrders(
      scope,
      { pageNumber, pageSize: ORDERS_PAGE_SIZE },
      signal,
      { enrich: false },
    );
    all.push(...page.orders);
    totalPages = page.totalPages;
    pageNumber += 1;
  } while (pageNumber <= totalPages && pageNumber <= MAX_PAGES);
  return all;
}

/**
 * "Luqma collection" — a read-only, Owner-scoped page that explains exactly
 * how much commission Luqma will collect from this restaurant and why:
 * totals, delivered/cancelled/app orders, and a step-by-step money ledger.
 * The amount due comes from GET /api/Commission/GetMySummary (the only
 * Commission endpoint open to Owners); the collection itself is executed by
 * the Luqma Super Admin, so this page intentionally has no collect action.
 */
export default function CommissionPage() {
  const { scope } = useStore();
  return <CommissionContent key={scope ? `${scope.ownerId}:${scope.storeId}` : 'unverified'} />;
}

function CommissionContent() {
  const { t, locale } = useI18n();
  const { scope, store } = useStore();
  const [orders, setOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState<CommissionSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!scope) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(false);
    try {
      const [allOrders, mySummary] = await Promise.all([
        fetchAllOrders(scope),
        getMyCommissionSummary(scope).catch(() => null),
      ]);
      if (requestRef.current !== requestId) return;
      setOrders(allOrders);
      setSummary(mySummary);
    } catch {
      if (requestRef.current === requestId) setError(true);
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => calculateCommissionStats(orders, summary), [orders, summary]);
  const latestOrders = useMemo(() => sortOrdersNewestFirst(orders).slice(0, 8), [orders]);
  const storeName = store ? getStoreName(store, locale) : null;

  const money = (value: number) =>
    formatCurrency(value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const count = (value: number) => formatNumber(value, locale, { maximumFractionDigits: 0 });
  const pct = (value: number | null) => (value === null ? '—' : formatPercent(value, locale));
  const share = (part: number) =>
    stats.totalOrders > 0 ? (part / stats.totalOrders) * 100 : null;

  const typeRows: { type: OrderType; icon: typeof Bike; label: string; value: number }[] = [
    { type: 'delivery', icon: Bike, label: t('orders.typeDelivery'), value: stats.deliveryOrders },
    { type: 'pickup', icon: ShoppingBag, label: t('orders.typePickup'), value: stats.pickupOrders },
    { type: 'dine_in', icon: Armchair, label: t('orders.typeDineIn'), value: stats.dineInOrders },
  ];

  return (
    <div>
      <PageHeader
        eyebrow={t('orders.eyebrow')}
        title={t('commission.title')}
        description={t('commission.subtitle')}
        meta={storeName ? <Badge tone="accent">{storeName}</Badge> : undefined}
        actions={
          <Button
            variant="secondary"
            loading={loading}
            icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void load()}
          >
            {t('orders.refresh')}
          </Button>
        }
      />

      {error ? (
        <Panel>
          <EmptyState
            icon={<Wallet size={22} aria-hidden="true" />}
            title={t('commission.loadError')}
            body=""
            action={
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                {t('store.retry')}
              </Button>
            }
          />
        </Panel>
      ) : loading && orders.length === 0 ? (
        <div className={styles.loading} aria-busy="true">
          {[0, 1, 2, 3].map((slot) => (
            <div className={styles.skeleton} key={slot} />
          ))}
          <span className="sr-only">{t('commission.loading')}</span>
        </div>
      ) : (
        <>
          <Panel className={styles.hero}>
            <div className={styles.heroMain}>
              <span className={styles.heroLabel}>
                <Wallet size={16} strokeWidth={1.8} aria-hidden="true" />
                {t('commission.dueNow')}
              </span>
              <span className={styles.heroAmount}>{money(stats.pendingCommission)}</span>
              <span className={styles.heroHint}>
                {t('commission.dueFrom', { count: count(stats.pendingOrdersCount) })}
              </span>
            </div>
            <dl className={styles.heroFacts}>
              <div>
                <dt>{t('commission.rate')}</dt>
                <dd>
                  {stats.commissionRate === null
                    ? '—'
                    : formatPercent(stats.commissionRate, locale)}
                </dd>
              </div>
              <div>
                <dt>{t('commission.avgPerOrder')}</dt>
                <dd>
                  {stats.averageCommissionPerPendingOrder === null
                    ? '—'
                    : money(stats.averageCommissionPerPendingOrder)}
                </dd>
              </div>
              <div>
                <dt>{t('commission.lastCollection')}</dt>
                <dd>
                  {stats.lastCollectedAt
                    ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
                        dateStyle: 'medium',
                      }).format(new Date(stats.lastCollectedAt))
                    : t('commission.neverCollected')}
                </dd>
              </div>
            </dl>
          </Panel>

          <div className={styles.statGrid}>
            <Panel className={styles.statCard}>
              <span className={styles.statIcon}>
                <ShoppingBag size={19} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <strong className={styles.statValue}>{count(stats.totalOrders)}</strong>
              <span className={styles.statLabel}>{t('commission.totalOrders')}</span>
            </Panel>
            <Panel className={styles.statCard} data-tone="success">
              <span className={styles.statIcon}>
                <PackageCheck size={19} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <strong className={styles.statValue}>{count(stats.deliveredOrders)}</strong>
              <span className={styles.statLabel}>{t('commission.deliveredOrders')}</span>
              <span className={styles.statHint}>
                {t('commission.completion')} · {pct(stats.completionRate)}
              </span>
            </Panel>
            <Panel className={styles.statCard} data-tone="danger">
              <span className={styles.statIcon}>
                <XCircle size={19} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <strong className={styles.statValue}>{count(stats.cancelledOrders)}</strong>
              <span className={styles.statLabel}>{t('commission.cancelledOrders')}</span>
              <span className={styles.statHint}>
                {t('commission.cancellation')} · {pct(stats.cancellationRate)}
              </span>
            </Panel>
            <Panel className={styles.statCard} data-tone="info">
              <span className={styles.statIcon}>
                <Smartphone size={19} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <strong className={styles.statValue}>{count(stats.appOrders)}</strong>
              <span className={styles.statLabel}>{t('commission.appOrders')}</span>
              <span className={styles.statHint}>{t('commission.appOrdersHint')}</span>
            </Panel>
          </div>

          <div className={styles.breakdownGrid}>
            <Panel>
              <h2 className={styles.panelTitle}>{t('commission.statusTitle')}</h2>
              <p className={styles.panelSubtitle}>{t('commission.statusSubtitle')}</p>
              <ul className={styles.barList}>
                {ORDER_STATUSES.map((status) => {
                  const value = stats.byStatus[status];
                  const meta = orderStatusMeta[status];
                  return (
                    <li className={styles.barRow} key={status}>
                      <span className={styles.barLabel}>
                        <span
                          className={styles.dot}
                          style={{ background: meta.color }}
                          aria-hidden="true"
                        />
                        {t(meta.labelKey)}
                      </span>
                      <span className={styles.barTrack}>
                        <span
                          className={styles.barFill}
                          style={{
                            width: `${Math.round(share(value) ?? 0)}%`,
                            background: meta.color,
                          }}
                        />
                      </span>
                      <span className={styles.barValue}>
                        {count(value)} · {pct(share(value))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Panel>

            <Panel>
              <h2 className={styles.panelTitle}>{t('commission.channelTitle')}</h2>
              <p className={styles.panelSubtitle}>{t('commission.channelSubtitle')}</p>
              <ul className={styles.barList}>
                {typeRows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <li className={styles.barRow} key={row.type}>
                      <span className={styles.barLabel}>
                        <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                        {row.label}
                      </span>
                      <span className={styles.barTrack}>
                        <span
                          className={styles.barFill}
                          style={{ width: `${Math.round(share(row.value) ?? 0)}%` }}
                        />
                      </span>
                      <span className={styles.barValue}>
                        {count(row.value)} · {pct(share(row.value))}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className={styles.channelNote}>
                <Smartphone size={14} strokeWidth={1.8} aria-hidden="true" />
                {t('commission.channelAppNote', {
                  app: count(stats.appOrders),
                  dineIn: count(stats.dineInOrders),
                })}
              </p>
            </Panel>
          </div>

          <Panel className={styles.ledger}>
            <h2 className={styles.panelTitle}>{t('commission.ledgerTitle')}</h2>
            <p className={styles.panelSubtitle}>{t('commission.ledgerSubtitle')}</p>
            <dl className={styles.ledgerRows}>
              <div className={styles.ledgerRow}>
                <dt>{t('commission.base')}</dt>
                <dd>{money(stats.itemsSubtotal)}</dd>
              </div>
              <div className={styles.ledgerRow}>
                <dt>{t('commission.deliveryFees')}</dt>
                <dd>{money(stats.deliveryFees)}</dd>
              </div>
              <div className={styles.ledgerRow}>
                <dt>{t('commission.totalSales')}</dt>
                <dd>{money(stats.totalSales)}</dd>
              </div>
              <div className={styles.ledgerRow}>
                <dt>
                  {t('commission.formula', {
                    rate:
                      stats.commissionRate === null
                        ? '—'
                        : formatPercent(stats.commissionRate, locale),
                  })}
                </dt>
                <dd>{money(stats.pendingCommission + stats.collectedCommission)}</dd>
              </div>
              <div className={styles.ledgerRow}>
                <dt>{t('commission.cancelledCommission')}</dt>
                <dd className={styles.excluded}>− {money(stats.cancelledCommission)}</dd>
              </div>
              <div className={styles.ledgerRow}>
                <dt>{t('commission.collectedBefore')}</dt>
                <dd>− {money(stats.collectedCommission)}</dd>
              </div>
              <div className={styles.ledgerTotal}>
                <dt>{t('commission.dueNow')}</dt>
                <dd>{money(stats.pendingCommission)}</dd>
              </div>
            </dl>
          </Panel>

          <Panel padded={false} className={styles.latestCard}>
            <div className={styles.latestHead}>
              <div>
                <h2 className={styles.panelTitle}>{t('commission.latestTitle')}</h2>
                <p className={styles.panelSubtitle}>{t('commission.latestSubtitle')}</p>
              </div>
              <ButtonLink to="/orders" variant="secondary" size="sm">
                {t('commission.viewOrders')}
              </ButtonLink>
            </div>
            {latestOrders.length === 0 ? (
              <EmptyState
                icon={<ShoppingBag size={22} aria-hidden="true" />}
                title={t('commission.latestEmpty')}
                body=""
              />
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>{t('commission.col.order')}</th>
                      <th>{t('commission.col.type')}</th>
                      <th>{t('commission.col.status')}</th>
                      <th>{t('commission.col.items')}</th>
                      <th>{t('commission.col.commission')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {latestOrders.map((order) => (
                      <tr key={order.id} data-cancelled={order.status === 'cancelled' || undefined}>
                        <td className={styles.orderRef}>{searchDisplayId(order)}</td>
                        <td>
                          {t(
                            {
                              delivery: 'orders.typeDelivery',
                              pickup: 'orders.typePickup',
                              dine_in: 'orders.typeDineIn',
                            }[order.orderType] as Parameters<typeof t>[0],
                          )}
                        </td>
                        <td>
                          <StatusBadge meta={orderStatusMeta[order.status]} />
                        </td>
                        <td>{money(order.subtotal ?? order.total)}</td>
                        <td className={styles.commissionCell}>
                          {order.status === 'cancelled'
                            ? t('commission.excluded')
                            : money(order.commissionAmount ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <div className={styles.note} role="note">
            <Info size={17} strokeWidth={1.8} aria-hidden="true" />
            <p>
              <strong>{t('commission.noteTitle')}</strong> {t('commission.noteBody')}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
