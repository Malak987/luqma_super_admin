import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Clock3,
  Download,
  Eye,
  Layers,
  Lightbulb,
  Megaphone,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  TrendingDown,
  Trophy,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { useToast } from '../../components/feedback/ToastContext';
import {
  formatCurrency,
  formatHour,
  formatNumber,
  formatRelativeMinutes,
} from '../../lib/format';
import { orderStatusMeta } from '../../lib/status';
import { Avatar, SegmentedControl, StatusBadge } from '../../components/ui/Primitives';
import { Button, ButtonLink } from '../../components/ui/Button';
import { IconButton } from '../../components/ui/IconButton';
import { DataTable, type Column } from '../../components/ui/DataTable';
import { EmptyState, PageHeader, SectionCard } from '../../components/ui/Panel';
import { StatCard } from '../../components/ui/StatCard';
import { RevenueChart } from '../../components/charts/RevenueChart';
import { StatusDonut } from '../../components/charts/StatusDonut';
import { getAllOrders, getOrders } from '../orders/api/order.api';
import { getMenuItemImageMap } from '../orders/api/orderItemImages';
import { resolveAssetUrl } from '../../lib/api/media';
import { getStoreName } from '../store/domain/store';
import {
  orderItemsCount,
  orderMinutesAgo,
  searchDisplayId,
  type Order,
} from '../orders/domain/order';
import { ORDER_STATUSES } from '../orders/domain/orderStatus';
import { getMyCommissionSummary } from '../commission/api/commission.api';
import { calculateCommissionStats, type CommissionSummary } from '../commission/domain/commission';
import { OrderDrawer } from '../orders/OrderDrawer';
import { Logo } from '../../components/brand/Logo';
import { RestaurantIdentityCard } from '../store/ui/RestaurantIdentityCard';
import { RestaurantRatingsCard } from '../store/ui/RestaurantRatingsCard';
import { useStore } from '../store/session/context';
import {
  analyzeOrders,
  buildDailySeries,
  dayKey,
  periodAverageOrderValue,
  periodDelta,
  salesName,
} from './domain/analytics';
import type { RestaurantReportInput } from './domain/report';
import styles from './OverviewPage.module.css';

const TYPE_LABEL = {
  delivery: 'orders.typeDelivery',
  pickup: 'orders.typePickup',
  dine_in: 'orders.typeDineIn',
} as const;

function pctChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return ((current - previous) / previous) * 100;
}

/**
 * Owner home — every number on this page is real and computed from the
 * restaurant's own orders (GET /api/Order/GetAll): KPIs, revenue chart,
 * status mix, recent orders, best/least sellers, top addon, true peak
 * hour, and a working CSV export of the whole restaurant report.
 */
export default function OverviewPage() {
  const { scope } = useStore();
  return <OverviewContent key={scope ? `${scope.ownerId}:${scope.storeId}` : 'unverified'} />;
}

function OverviewContent() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const { scope, store } = useStore();
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('7d');
  const [orders, setOrders] = useState<Order[]>([]);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState<CommissionSummary | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!scope) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(false);
    try {
      const [allOrders, recentPage, mySummary] = await Promise.all([
        getAllOrders(scope),
        getOrders(scope, { pageNumber: 1, pageSize: 8 }),
        getMyCommissionSummary(scope).catch(() => null),
      ]);
      if (requestRef.current !== requestId) return;
      setOrders(allOrders);
      setRecentOrders(recentPage.orders);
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

  const analytics = useMemo(() => analyzeOrders(orders), [orders]);

  const [itemImages, setItemImages] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!scope) return;
    let active = true;
    getMenuItemImageMap(scope)
      .then((map) => {
        if (active) setItemImages(map);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [scope]);

  const heroStats = useMemo(() => {
    const todayKey = dayKey(new Date());
    const todays = orders.filter(
      (order) => order.createdAt && dayKey(new Date(order.createdAt)) === todayKey,
    );
    const activeToday = todays.filter((order) => order.status !== 'cancelled');
    const deliveredToday = activeToday.filter((order) => order.status === 'delivered').length;
    return {
      todayOrders: analytics.todayOrders,
      todayRevenue: analytics.revenueByDay[todayKey] ?? 0,
      pending: orders.filter((order) => order.status === 'pending').length,
      completion:
        activeToday.length > 0 ? Math.round((deliveredToday / activeToday.length) * 100) : 0,
    };
  }, [orders, analytics]);
  const commission = useMemo(
    () => calculateCommissionStats(orders, summary),
    [orders, summary],
  );

  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
  const series = useMemo(
    () => buildDailySeries(analytics.revenueByDay, days),
    [analytics, days],
  );
  const revenueSpark = useMemo(
    () => buildDailySeries(analytics.revenueByDay, 14).current,
    [analytics],
  );
  const ordersSpark = useMemo(
    () => buildDailySeries(analytics.ordersByDay, 14).current,
    [analytics],
  );

  const revenueDelta = periodDelta(analytics.revenueByDay, 30);
  const ordersDelta = periodDelta(analytics.ordersByDay, 30);
  const todayDelta = pctChange(analytics.todayOrders, analytics.yesterdayOrders);
  const aovNow = periodAverageOrderValue(orders, 30);
  const aovBefore = periodAverageOrderValue(orders, 30, new Date(), 1);
  const aovDelta = aovNow !== null && aovBefore !== null ? pctChange(aovNow, aovBefore) : 0;

  const peakMax = Math.max(1, ...analytics.ordersByHour);
  const topItemQuantity = analytics.items[0]?.quantity ?? 1;

  const handleExport = async () => {
    if (!store) return;
    const generatedAt = new Date();
    const input: RestaurantReportInput = {
      storeNameAr: store.nameAr,
      storeNameEn: store.nameEn,
      storeId: store.id,
      generatedAt,
      analytics,
      commission,
      orders,
      averageRating: store.averageRating,
      ratingsCount: store.ratingsCount,
    };
    const { downloadRestaurantExcel } = await import('./domain/reportExcel');
    const safeName = (store.nameEn || 'restaurant').replace(/[^\w-]+/g, '-').toLowerCase();
    await downloadRestaurantExcel(input, `luqma-${safeName}-report-${dayKey(generatedAt)}.xlsx`);
    toast(t('overview.exportDone'));
  };

  const insights: {
    key: string;
    icon: typeof Trophy;
    tone: 'success' | 'danger' | 'accent' | 'info';
    title: string;
    body: string;
  }[] = [];
  if (analytics.bestItem) {
    insights.push({
      key: 'best',
      icon: Trophy,
      tone: 'success',
      title: t('overview.bestSeller'),
      body: t('overview.bestSellerTip', {
        name: salesName(analytics.bestItem, locale),
        count: formatNumber(analytics.bestItem.quantity, locale),
        revenue: formatCurrency(analytics.bestItem.revenue, locale),
      }),
    });
  }
  if (analytics.leastItem) {
    insights.push({
      key: 'least',
      icon: TrendingDown,
      tone: 'danger',
      title: t('overview.leastSeller'),
      body: t('overview.leastSellerTip', {
        name: salesName(analytics.leastItem, locale),
        count: formatNumber(analytics.leastItem.quantity, locale),
      }),
    });
  }
  if (analytics.bestAddon) {
    insights.push({
      key: 'addon',
      icon: Layers,
      tone: 'accent',
      title: t('overview.topAddon'),
      body: t('overview.topAddonTip', {
        name: salesName(analytics.bestAddon, locale),
        count: formatNumber(analytics.bestAddon.quantity, locale),
      }),
    });
  }
  if (analytics.peakHour !== null) {
    insights.push({
      key: 'peak',
      icon: Clock3,
      tone: 'info',
      title: t('overview.peakInsight'),
      body: t('overview.peakInsightTip', {
        hour: formatHour(analytics.peakHour, locale),
        count: formatNumber(analytics.peakHourOrders, locale),
      }),
    });
  }

  const columns: Column<Order>[] = [
    {
      key: 'order',
      header: t('orders.table.order'),
      render: (order) => (
        <div className={styles.orderCell}>
          <span className={styles.orderId}>{searchDisplayId(order)}</span>
          <span className={styles.orderItems}>
            {t('common.items', { count: orderItemsCount(order) })}
          </span>
        </div>
      ),
    },
    {
      key: 'customer',
      header: t('orders.table.customer'),
      render: (order) => (
        <div className={styles.customerCell}>
          <Avatar name={order.customerName || '—'} tone={0} size="sm" />
          <span>{order.customerName || t('orders.unknownCustomer')}</span>
        </div>
      ),
    },
    {
      key: 'type',
      header: t('orders.table.type'),
      render: (order) => t(TYPE_LABEL[order.orderType]),
    },
    {
      key: 'total',
      header: t('orders.table.total'),
      align: 'end',
      render: (order) => (
        <span className={styles.amount}>{formatCurrency(order.total, locale)}</span>
      ),
    },
    {
      key: 'status',
      header: t('orders.table.status'),
      render: (order) => <StatusBadge meta={orderStatusMeta[order.status]} />,
    },
    {
      key: 'time',
      header: t('orders.table.time'),
      align: 'end',
      render: (order) => {
        const minutes = orderMinutesAgo(order);
        return (
          <span className={styles.time}>
            {minutes === null ? '—' : formatRelativeMinutes(minutes, locale)}
          </span>
        );
      },
    },
    {
      key: 'action',
      header: '',
      align: 'end',
      render: (order) => (
        <IconButton
          label={t('orders.table.view')}
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            setSelectedOrder(order);
          }}
        >
          <Eye size={14} strokeWidth={1.8} aria-hidden="true" />
        </IconButton>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        eyebrow={t('overview.eyebrow')}
        title={t('overview.title')}
        description={t('overview.subtitle')}
        actions={
          <>
            <span className={styles.dateChip}>
              <CalendarDays size={14} strokeWidth={1.8} aria-hidden="true" />
              {new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
                dateStyle: 'full',
              }).format(new Date())}
            </span>
            <Button
              variant="secondary"
              loading={loading}
              icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void load()}
            >
              {t('orders.refresh')}
            </Button>
            <Button
              variant="primary"
              disabled={loading || !store}
              icon={<Download size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={() => void handleExport()}
            >
              {t('overview.export')}
            </Button>
          </>
        }
      />

      {store && (
        <section className={styles.hero} aria-label={t('overview.heroTodayOrders')}>
          <div className={styles.heroCopy}>
            <h2 className={styles.heroTitle}>{t('overview.heroHello', { name: getStoreName(store, locale) })}</h2>
            <p className={styles.heroSubtitle}>{t('overview.heroSubtitle')}</p>
            <div className={styles.heroChips}>
              <span className={styles.heroChip}>
                <ShoppingBag size={14} strokeWidth={1.9} aria-hidden="true" />
                {t('overview.heroTodayOrders')}: <strong>{formatNumber(heroStats.todayOrders, locale)}</strong>
              </span>
              <span className={styles.heroChip}>
                <Wallet size={14} strokeWidth={1.9} aria-hidden="true" />
                {t('overview.heroTodayRevenue')}: <strong>{formatCurrency(heroStats.todayRevenue, locale)}</strong>
              </span>
              <span className={styles.heroChip}>
                <Clock3 size={14} strokeWidth={1.9} aria-hidden="true" />
                {t('overview.heroPending')}: <strong>{formatNumber(heroStats.pending, locale)}</strong>
              </span>
            </div>
            <div className={styles.heroProgressRow}>
              <span>{t('overview.heroCompletion')}</span>
              <strong>{formatNumber(heroStats.completion, locale)}%</strong>
            </div>
            <div className={styles.heroProgress} aria-hidden="true">
              <span className={styles.heroProgressFill} style={{ width: `${heroStats.completion}%` }} />
            </div>
            <div className={styles.heroActions}>
              <ButtonLink to="/orders" className={styles.heroPrimaryAction}>
                {t('overview.heroViewOrders')}
              </ButtonLink>
              <ButtonLink to="/advertisements" className={styles.heroGhostAction}>
                <Megaphone size={15} strokeWidth={1.9} aria-hidden="true" />
                {t('overview.heroNewAd')}
              </ButtonLink>
            </div>
          </div>
          <div className={styles.heroBrand} aria-hidden="true">
            <Logo variant="dark" className={styles.heroLogo} />
          </div>
        </section>
      )}

      <RestaurantIdentityCard />

      {error ? (
        <EmptyState
          icon={<Wallet size={22} aria-hidden="true" />}
          title={t('overview.loadError')}
          body=""
          action={
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              {t('store.retry')}
            </Button>
          }
        />
      ) : loading && orders.length === 0 ? (
        <div className={styles.loadingGrid} aria-busy="true">
          {[0, 1, 2, 3].map((slot) => (
            <div className={styles.skeleton} key={slot} />
          ))}
          <span className="sr-only">{t('overview.loading')}</span>
        </div>
      ) : (
        <>
          <div className={styles.statsGrid}>
            <StatCard
              label={t('overview.kpiRevenue')}
              value={formatCurrency(analytics.totalRevenue, locale)}
              delta={revenueDelta}
              icon={<Wallet size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="primary"
              spark={revenueSpark}
              sparkTone="primary"
            />
            <StatCard
              label={t('overview.kpiOrders')}
              value={formatNumber(analytics.totalOrders, locale)}
              delta={ordersDelta}
              icon={<ShoppingBag size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="accent"
              spark={ordersSpark}
              sparkTone="accent"
            />
            <StatCard
              label={t('overview.kpiToday')}
              value={formatNumber(analytics.todayOrders, locale)}
              delta={todayDelta}
              hint={t('overview.vsYesterday')}
              icon={<CalendarDays size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="success"
              spark={analytics.ordersByHour}
              sparkTone="success"
            />
            <StatCard
              label={t('overview.kpiAverage')}
              value={
                analytics.averageOrderValue === null
                  ? '—'
                  : formatCurrency(analytics.averageOrderValue, locale, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })
              }
              delta={aovDelta}
              icon={<ReceiptText size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="info"
              spark={revenueSpark}
              sparkTone="info"
            />
          </div>

          <div className={styles.mainGrid}>
            <SectionCard
              title={t('overview.revenueTitle')}
              subtitle={t('overview.revenueSubtitle')}
              className={styles.revenueCard}
              action={
                <SegmentedControl
                  size="sm"
                  ariaLabel={t('overview.revenueTitle')}
                  value={range}
                  onChange={setRange}
                  options={[
                    { value: '7d', label: t('overview.range7') },
                    { value: '30d', label: t('overview.range30') },
                    { value: '90d', label: t('overview.range90') },
                  ]}
                />
              }
            >
              <div className={styles.legend}>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} aria-hidden="true" />
                  {t('overview.revenueLegend')}
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendDash} aria-hidden="true" />
                  {t('overview.previousLegend')}
                </span>
              </div>
              <RevenueChart
                labels={series.labels}
                current={series.current}
                previous={series.previous}
                formatX={(label) =>
                  new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
                    day: 'numeric',
                    month: 'short',
                  }).format(new Date(`${label}T00:00:00`))
                }
                formatY={(value) =>
                  formatNumber(value, locale, { notation: 'compact', maximumFractionDigits: 0 })
                }
                formatValue={(value) => formatCurrency(value, locale)}
                ariaLabel={t('chart.ariaRevenue')}
              />
            </SectionCard>

            <SectionCard
              title={t('overview.statusTitle')}
              subtitle={t('overview.statusSubtitle')}
              className={styles.donutCard}
              bodyClassName={styles.donutBody}
            >
              <StatusDonut
                slices={ORDER_STATUSES.filter(
                  (status) => analytics.statusCounts[status] > 0,
                ).map((status) => ({
                  label: t(orderStatusMeta[status].labelKey),
                  count: analytics.statusCounts[status],
                  color: orderStatusMeta[status].color,
                }))}
                centerLabel={t('overview.statusTotal')}
                ariaLabel={t('overview.statusTitle')}
              />
            </SectionCard>
          </div>

          <div className={styles.mainGrid}>
            <SectionCard
              title={t('overview.recentOrdersTitle')}
              subtitle={t('overview.recentOrdersSubtitle')}
              className={styles.ordersCard}
              bodyClassName={styles.tableBody}
              action={
                <ButtonLink to="/orders" variant="secondary" size="sm">
                  {t('overview.viewAllOrders')}
                </ButtonLink>
              }
            >
              {recentOrders.length === 0 ? (
                <EmptyState
                  icon={<ShoppingBag size={22} aria-hidden="true" />}
                  title={t('overview.noOrders')}
                  body=""
                />
              ) : (
                <DataTable
                  columns={columns}
                  rows={recentOrders}
                  rowKey={(order) => order.id}
                  caption={t('overview.recentOrdersTitle')}
                  onRowClick={setSelectedOrder}
                  mobileCard={(order) => (
                    <button
                      type="button"
                      className={styles.mobileOrder}
                      onClick={() => setSelectedOrder(order)}
                    >
                      <span className={styles.mobileOrderTop}>
                        <span className={styles.orderId}>{searchDisplayId(order)}</span>
                        <StatusBadge meta={orderStatusMeta[order.status]} />
                      </span>
                      <span className={styles.mobileOrderMid}>
                        <span>
                          <Avatar name={order.customerName || '—'} tone={0} size="sm" />
                          {order.customerName || t('orders.unknownCustomer')}
                        </span>
                        <span>{t(TYPE_LABEL[order.orderType])}</span>
                      </span>
                      <span className={styles.mobileOrderBottom}>
                        <span className={styles.amount}>
                          {formatCurrency(order.total, locale)}
                        </span>
                        <span className={styles.time}>
                          {(() => {
                            const minutes = orderMinutesAgo(order);
                            return minutes === null
                              ? '—'
                              : formatRelativeMinutes(minutes, locale);
                          })()}
                        </span>
                      </span>
                    </button>
                  )}
                />
              )}
            </SectionCard>

            <SectionCard
              title={t('overview.insightsTitle')}
              subtitle={t('overview.insightsSubtitle')}
              className={styles.topCard}
            >
              {insights.length === 0 ? (
                <EmptyState
                  icon={<Lightbulb size={22} aria-hidden="true" />}
                  title={t('overview.noInsights')}
                  body=""
                />
              ) : (
                <ul className={styles.insightList}>
                  {insights.map((insight) => {
                    const Icon = insight.icon;
                    return (
                      <li className={styles.insightItem} key={insight.key}>
                        <span
                          className={styles.insightIcon}
                          data-tone={insight.tone}
                          aria-hidden="true"
                        >
                          <Icon size={17} strokeWidth={1.8} />
                        </span>
                        <div className={styles.insightCopy}>
                          <span className={styles.insightTitle}>{insight.title}</span>
                          <p className={styles.insightBody}>{insight.body}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </SectionCard>
          </div>

          <div className={styles.bottomGrid}>
            <SectionCard
              title={t('overview.topItemsTitle')}
              subtitle={t('overview.topItemsSubtitle')}
              className={styles.activityCard}
            >
              {analytics.items.length === 0 ? (
                <EmptyState
                  icon={<ShoppingBag size={22} aria-hidden="true" />}
                  title={t('overview.noOrders')}
                  body=""
                />
              ) : (
                <ul className={styles.restaurantList}>
                  {analytics.items.slice(0, 5).map((item, index) => (
                    <li className={styles.restaurantItem} key={item.key}>
                      <span className={styles.rank}>{String(index + 1).padStart(2, '0')}</span>
                      {(() => {
                        const raw = item.menuItemId
                          ? itemImages.get(item.menuItemId.toLowerCase())
                          : undefined;
                        const src = raw ? resolveAssetUrl(raw) : null;
                        return src ? (
                          <img
                            className={styles.itemThumb}
                            src={src}
                            alt=""
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <span className={styles.itemThumbFallback} aria-hidden="true">
                            <UtensilsCrossed size={17} strokeWidth={1.7} />
                          </span>
                        );
                      })()}
                      <div className={styles.restaurantCopy}>
                        <span className={styles.restaurantName}>
                          {salesName(item, locale)}
                          {index === 0 && (
                            <span className={styles.bestBadge}>{t('overview.bestBadge')}</span>
                          )}
                        </span>
                        <span className={styles.restaurantMeta}>
                          {t('overview.timesSold', {
                            count: formatNumber(item.quantity, locale),
                          })}
                        </span>
                        <span className={styles.progress}>
                          <span
                            className={styles.progressFill}
                            style={{
                              width: `${Math.round((item.quantity / topItemQuantity) * 100)}%`,
                            }}
                            aria-hidden="true"
                          />
                        </span>
                      </div>
                      <div className={styles.restaurantNumbers}>
                        <span className={styles.revenue}>
                          {formatCurrency(item.revenue, locale)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard
              title={t('overview.peakTitle')}
              subtitle={t('overview.peakSubtitle')}
              className={styles.peakCard}
            >
              <div className={styles.peakChart}>
                {analytics.ordersByHour.map((value, hour) => (
                  <div className={styles.peakBar} key={hour}>
                    <span className={styles.peakTrack}>
                      <span
                        className={styles.peakFill}
                        data-active={analytics.peakHour === hour || undefined}
                        style={{ height: `${Math.round((value / peakMax) * 100)}%` }}
                        aria-hidden="true"
                      />
                    </span>
                    <span className={styles.peakLabel}>
                      {hour % 3 === 0 ? formatHour(hour, locale) : ''}
                    </span>
                  </div>
                ))}
              </div>
              <p className={styles.peakNote}>
                <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
                {analytics.peakHour === null
                  ? t('overview.peakEmpty')
                  : t('overview.peakLabelReal', {
                      hour: formatHour(analytics.peakHour, locale),
                      count: formatNumber(analytics.peakHourOrders, locale),
                    })}
              </p>
            </SectionCard>
          </div>
        </>
      )}

      <RestaurantRatingsCard />

      <OrderDrawer order={selectedOrder} onClose={() => setSelectedOrder(null)} />
    </div>
  );
}
