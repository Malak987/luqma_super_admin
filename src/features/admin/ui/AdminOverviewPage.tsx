import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { SafeImage } from '../../../components/ui/SafeImage';
import { Link } from 'react-router-dom';
import { useSwrQuery } from '../../../lib/cache/useSwrQuery';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import {
  BellRing,
  Building2,
  CheckCircle2,
  Clock3,
  Crown,
  HandCoins,
  Megaphone,
  PauseCircle,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatCurrency, formatNumber, formatShortDate } from '../../../lib/format';
import { resolveAssetUrl } from '../../../lib/api/media';
import { orderStatusMeta } from '../../../lib/status';
import { Button, ButtonLink } from '../../../components/ui/Button';
import { EmptyState, PageHeader, SectionCard } from '../../../components/ui/Panel';
import { StatCard } from '../../../components/ui/StatCard';
import { StatusDonut } from '../../../components/charts/StatusDonut';
import { RevenueChart } from '../../../components/charts/RevenueChart';
import { buildDailySeries, dayKey } from '../../overview/domain/analytics';
import { HorizontalBars } from '../../../components/charts/HorizontalBars';
import { Avatar } from '../../../components/ui/Primitives';
import { Logo } from '../../../components/brand/Logo';
import {
  getAllStores,
  getAllUsers,
  getRecentPlatformOrders,
  getStoresCommissionSummary,
} from '../api/admin.api';
import { getPendingAdsQueue } from '../api/adminQueries';
import { adDisplayStatus, type AdminStore, type AdminUser, type CommissionStoreSummary, type PlatformOrder } from '../domain/admin';
import { platformOrderStore, type OrderStoreState } from '../../platform/orderStore';
import {
  countOrdersToday,
  countUsersSince,
  isRevenueOrder,
  itemSalesName,
  newestUsers,
  storeSalesName,
  summarizeStoreSales,
  topOrderedItems,
} from '../domain/analytics';
import styles from './Admin.module.css';

const STATUS_COLORS: Record<PlatformOrder['status'], string> = {
  pending: '#d97706',
  confirmed: '#2563eb',
  preparing: '#7c3aed',
  ready: '#0891b2',
  on_the_way: '#4f46e5',
  delivered: '#2e9e62',
  cancelled: '#b91c1c',
};

/**
 * Platform overview — live analytics + alerts from platform-scoped
 * endpoints. Order analytics run over the latest-orders sample and say so;
 * nothing is estimated or invented.
 */
function subscribeOrderStore(listener: () => void): () => void {
  return platformOrderStore.subscribe(listener);
}

function getOrderStoreState(): OrderStoreState {
  return platformOrderStore.getSnapshot();
}

/**
 * Platform overview — SWR-driven: every source is served from the
 * centralized cache (5–15 min TTLs), revalidated only when stale, and
 * invalidated by mutations. New orders from the centralized watcher are
 * merged into the sample LOCALLY (no extra requests), so today's counters
 * update the moment an order arrives. No background polling loop remains.
 */
export default function AdminOverviewPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();

  const storesQ = useSwrQuery<{ items: AdminStore[]; total: number | null }>(
    cacheKeys.stores('all'),
    () => getAllStores({ pageSize: 100 }),
    { ttlMs: TTL.stores },
  );
  const usersQ = useSwrQuery<AdminUser[]>(cacheKeys.users(), () => getAllUsers(), {
    ttlMs: TTL.users,
  });
  const ordersQ = useSwrQuery<PlatformOrder[]>(
    cacheKeys.recentOrders(300),
    () => getRecentPlatformOrders(300),
    { ttlMs: TTL.historicalOrders },
  );
  const adsQ = useSwrQuery(cacheKeys.adsQueue(), () => getPendingAdsQueue(), {
    ttlMs: TTL.advertisements,
  });
  const summariesQ = useSwrQuery<CommissionStoreSummary[]>(
    cacheKeys.commissionSummary(),
    () => getStoresCommissionSummary(),
    { ttlMs: TTL.financialReports },
  );

  const storeState = useSyncExternalStore(subscribeOrderStore, getOrderStoreState, getOrderStoreState);

  const stores = useMemo(() => storesQ.data?.items ?? [], [storesQ.data]);
  const users = useMemo(() => usersQ.data ?? [], [usersQ.data]);
  const ads = useMemo(() => adsQ.data?.ads ?? [], [adsQ.data]);
  const summaries = useMemo(() => summariesQ.data ?? [], [summariesQ.data]);

  // Local updates: merge watcher-known orders into the cached sample so
  // statistics stay live without any dashboard refetch.
  const orders = useMemo(() => {
    const base = ordersQ.data ?? [];
    if (storeState.orders.length === 0) return base;
    const seen = new Set(base.map((order) => order.id));
    const extras = storeState.orders.filter((order) => !seen.has(order.id));
    if (extras.length === 0) return base;
    const merged = [...base, ...extras].sort((a, b) => {
      const aAt = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
      const bAt = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
      if (Number.isFinite(aAt) && Number.isFinite(bAt) && aAt !== bAt) return bAt - aAt;
      return 0;
    });
    return merged.slice(0, 300);
  }, [ordersQ.data, storeState]);

  const loading =
    storesQ.isLoading || usersQ.isLoading || ordersQ.isLoading || adsQ.isLoading || summariesQ.isLoading;
  const error = storesQ.error !== null && storesQ.data === null;

  const refresh = useCallback(async () => {
    try {
      await Promise.all([
        storesQ.refresh(),
        usersQ.refresh(),
        ordersQ.refresh(),
        adsQ.refresh(),
        summariesQ.refresh(),
      ]);
    } catch {
      toast(t('admin.loadError'), 'error');
    }
  }, [storesQ, usersQ, ordersQ, adsQ, summariesQ, toast, t]);

  const activeStores = useMemo(() => stores.filter((store) => store.isActive).length, [stores]);
  const pendingAds = useMemo(() => ads.filter((ad) => adDisplayStatus(ad) === 'pending'), [ads]);
  const pendingCommission = useMemo(
    () => summaries.reduce((sum, row) => sum + row.pendingCommission, 0),
    [summaries],
  );
  const owingStores = useMemo(() => summaries.filter((row) => row.pendingCommission > 0), [summaries]);
  const newCustomersWeek = useMemo(() => countUsersSince(users, 7), [users]);
  const ordersToday = useMemo(() => countOrdersToday(orders), [orders]);
  const deliveredRevenue = useMemo(
    () => orders.filter(isRevenueOrder).reduce((sum, order) => sum + order.total, 0),
    [orders],
  );
  const deliveredCount = useMemo(() => orders.filter(isRevenueOrder).length, [orders]);
  const averageOrderValue = deliveredCount > 0 ? deliveredRevenue / deliveredCount : null;

  const openNowCount = useMemo(
    () => stores.filter((store) => store.isActive && store.isOpenNow === true).length,
    [stores],
  );

  const topStores = useMemo(() => summarizeStoreSales(orders).slice(0, 5), [orders]);
  const topItems = useMemo(() => topOrderedItems(orders, 5), [orders]);
  const latestCustomers = useMemo(() => {
    const customers = users.filter((user) => user.role === 'User');
    return newestUsers(customers.length > 0 ? customers : users, 5);
  }, [users]);

  const revenueByDay = useMemo(() => {
    const map: Record<string, number> = {};
    for (const order of orders) {
      if (!isRevenueOrder(order) || !order.createdAt) continue;
      const date = new Date(order.createdAt);
      if (Number.isNaN(date.getTime())) continue;
      const key = dayKey(date);
      map[key] = (map[key] ?? 0) + order.total;
    }
    return map;
  }, [orders]);
  const trendSeries = useMemo(() => buildDailySeries(revenueByDay, 14), [revenueByDay]);

  const statusSlices = useMemo(() => {
    const counts = new Map<PlatformOrder['status'], number>();
    for (const order of orders) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
    return [...counts.entries()].map(([status, count]) => ({
      label: t(orderStatusMeta[status].labelKey),
      count,
      color: STATUS_COLORS[status],
    }));
  }, [orders, t]);

  const alerts = useMemo(
    () =>
      [
        newCustomersWeek > 0
          ? { key: 'customers', icon: UserPlus, text: t('admin.alert.newCustomers', { count: formatNumber(newCustomersWeek, locale) }), to: '/users' }
          : null,
        pendingAds.length > 0
          ? { key: 'ads', icon: Megaphone, text: t('admin.alert.pendingAds', { count: formatNumber(pendingAds.length, locale) }), to: '/advertisements' }
          : null,
        owingStores.length > 0
          ? { key: 'owing', icon: HandCoins, text: t('admin.alert.owingStores', { count: formatNumber(owingStores.length, locale) }), to: '/commission' }
          : null,
        ordersToday > 0
          ? { key: 'today', icon: ShoppingBag, text: t('admin.alert.ordersToday', { count: formatNumber(ordersToday, locale) }), to: '/orders' }
          : null,
        stores.length - activeStores > 0
          ? { key: 'inactive', icon: PauseCircle, text: t('admin.alert.inactiveStores', { count: formatNumber(stores.length - activeStores, locale) }), to: '/stores' }
          : null,
      ].filter((row): row is NonNullable<typeof row> => row !== null),
    [newCustomersWeek, pendingAds.length, owingStores.length, ordersToday, stores.length, activeStores, locale, t],
  );

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.nav.overview')}
        description={t('admin.heroSubtitle')}
        actions={
          <Button
            variant="secondary"
            loading={loading}
            icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void refresh()}
          >
            {t('orders.refresh')}
          </Button>
        }
      />

      <section className={styles.hero} aria-label={t('admin.console')}>
        <div className={styles.heroCopy}>
          <h2 className={styles.heroTitle}>{t('admin.heroHello')}</h2>
          <p className={styles.heroSubtitle}>{t('admin.heroSubtitle')}</p>
          <div className={styles.heroChips}>
            <span className={styles.heroChip}>
              <Building2 size={14} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.heroStores')}: <strong>{formatNumber(stores.length, locale)}</strong>
            </span>
            <span className={styles.heroChip}>
              <Clock3 size={14} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.heroOpenNow')}: <strong>{formatNumber(openNowCount, locale)}</strong>
            </span>
            <span className={styles.heroChip}>
              <ShoppingBag size={14} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.heroOrders')}: <strong>{formatNumber(ordersToday, locale)}</strong>
            </span>
            <span className={styles.heroChip}>
              <UserPlus size={14} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.kpiUsersNew')}: <strong>{formatNumber(newCustomersWeek, locale)}</strong>
            </span>
            <span className={styles.heroChip}>
              <Megaphone size={14} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.heroPendingAds')}: <strong>{formatNumber(pendingAds.length, locale)}</strong>
            </span>
            <span className={styles.heroChip}>
              <Wallet size={14} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.heroPendingCommission')}:{' '}
              <strong>{formatCurrency(pendingCommission, locale)}</strong>
            </span>
          </div>
        </div>
        <div className={styles.heroBrand} aria-hidden="true">
          <Logo variant="dark" className={styles.heroLogo} />
        </div>
      </section>

      {error && stores.length === 0 ? (
        <EmptyState
          icon={<Crown size={22} aria-hidden="true" />}
          title={t('admin.loadError')}
          body=""
          action={
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : loading && stores.length === 0 ? (
        <div className={styles.statsGrid} aria-busy="true">
          {[0, 1, 2, 3].map((slot) => (
            <div className={styles.skeleton} key={slot} />
          ))}
        </div>
      ) : (
        <>
          <div className={styles.statsGrid}>
            <StatCard
              label={t('admin.kpiStores')}
              value={formatNumber(stores.length, locale)}
              delta={0}
              icon={<Building2 size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="primary"
              hint={`${t('admin.kpiActiveStores')}: ${formatNumber(activeStores, locale)}`}
            />
            <StatCard
              label={t('admin.kpiUsers')}
              value={formatNumber(users.length, locale)}
              delta={0}
              icon={<Users size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="info"
              hint={`${t('admin.kpiUsersNew')}: ${formatNumber(newCustomersWeek, locale)}`}
            />
            <StatCard
              label={t('admin.kpiDeliveredRevenue')}
              value={formatCurrency(deliveredRevenue, locale)}
              delta={0}
              icon={<TrendingUp size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="accent"
              hint={t('admin.kpiOrdersSample', { count: formatNumber(orders.length, locale) })}
            />
            <StatCard
              label={t('admin.kpiAvgOrder')}
              value={averageOrderValue === null ? '—' : formatCurrency(averageOrderValue, locale)}
              delta={0}
              icon={<ShoppingBag size={18} strokeWidth={1.8} aria-hidden="true" />}
              tone="success"
              hint={`${t('admin.heroPendingCommission')}: ${formatCurrency(pendingCommission, locale)}`}
            />
          </div>

          <SectionCard title={t('admin.alerts.title')} subtitle={t('admin.alerts.sub')}>
            {alerts.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 size={22} aria-hidden="true" />}
                title={t('admin.alert.allClear')}
                body=""
              />
            ) : (
              <ul className={styles.list}>
                {alerts.map((alert) => {
                  const Icon = alert.icon;
                  return (
                    <li className={styles.listItem} key={alert.key}>
                      <span className={styles.thumbFallback} aria-hidden="true">
                        <Icon size={18} strokeWidth={1.7} />
                      </span>
                      <div className={styles.listMain}>
                        <span className={styles.listTitle}>{alert.text}</span>
                      </div>
                      <BellRing size={15} color="var(--warning)" aria-hidden="true" />
                      <ButtonLink to={alert.to} variant="secondary" size="sm">
                        {t('common.view')}
                      </ButtonLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

          <SectionCard title={t('admin.trend.title')} subtitle={t('admin.trend.sub')}>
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
              labels={trendSeries.labels}
              current={trendSeries.current}
              previous={trendSeries.previous}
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
              ariaLabel={t('admin.trend.title')}
            />
          </SectionCard>

          <div className={styles.grid2}>
            <SectionCard
              title={t('admin.analytics.topStores')}
              subtitle={t('admin.analytics.topStoresSub')}
              action={
                <ButtonLink to="/orders" variant="secondary" size="sm">
                  {t('common.viewAll')}
                </ButtonLink>
              }
            >
              {topStores.length === 0 ? (
                <EmptyState icon={<TrendingUp size={22} aria-hidden="true" />} title={t('admin.analytics.empty')} body="" />
              ) : (
                <HorizontalBars
                  locale={locale}
                  items={topStores.map((row, index) => ({
                    label: storeSalesName(row, locale),
                    value: row.revenue,
                    share: topStores[0].revenue > 0 ? (row.revenue / topStores[0].revenue) * 100 : 0,
                    color: index === 0 ? 'var(--chart-primary)' : undefined,
                  }))}
                  formatValue={(item) => {
                    const row = topStores.find((entry) => storeSalesName(entry, locale) === item.label);
                    return `${formatCurrency(item.value, locale)} · ${t('admin.analytics.ordersCount', { count: formatNumber(row?.ordersCount ?? 0, locale) })}`;
                  }}
                />
              )}
            </SectionCard>

            <SectionCard title={t('admin.analytics.statusMix')} subtitle={t('admin.analytics.statusMixSub')}>
              <StatusDonut
                slices={statusSlices}
                centerLabel={t('admin.kpiOrders')}
                ariaLabel={t('admin.analytics.statusMix')}
              />
            </SectionCard>
          </div>

          <div className={styles.grid2}>
            <SectionCard title={t('admin.analytics.topItems')} subtitle={t('admin.analytics.topItemsSub')}>
              {topItems.length === 0 ? (
                <EmptyState icon={<ShoppingBag size={22} aria-hidden="true" />} title={t('admin.analytics.empty')} body="" />
              ) : (
                <HorizontalBars
                  locale={locale}
                  items={topItems.map((item) => ({
                    label: itemSalesName(item, locale),
                    value: item.quantity,
                    share: topItems[0].quantity > 0 ? (item.quantity / topItems[0].quantity) * 100 : 0,
                  }))}
                  formatValue={(item) => `×${formatNumber(item.value, locale)} · ${formatCurrency(topItems.find((entry) => itemSalesName(entry, locale) === item.label)?.revenue ?? 0, locale)}`}
                />
              )}
            </SectionCard>

            <SectionCard
              title={t('admin.analytics.latestCustomers')}
              subtitle={t('admin.analytics.latestCustomersSub')}
              action={
                <ButtonLink to="/users" variant="secondary" size="sm">
                  {t('common.viewAll')}
                </ButtonLink>
              }
            >
              {latestCustomers.length === 0 ? (
                <EmptyState icon={<Users size={22} aria-hidden="true" />} title={t('admin.users.empty')} body="" />
              ) : (
                <ul className={styles.list}>
                  {latestCustomers.map((user) => (
                    <li className={styles.listItem} key={user.id}>
                      <Avatar name={user.userName || user.email || '?'} tone={0} size="sm" />
                      <div className={styles.listMain}>
                        <span className={styles.listTitle}>{user.userName || user.email || user.id}</span>
                        <span className={styles.listMeta}>{user.email ?? ''}</span>
                      </div>
                      {user.createdAt && (
                        <span className={styles.listMeta}>{formatShortDate(user.createdAt, locale)}</span>
                      )}
                      <span className={`${styles.pill} ${styles.pillSuccess}`}>{t('admin.users.newBadge')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          <SectionCard
            title={t('admin.pendingAdsTitle')}
            subtitle={t('admin.pendingAdsSub')}
            action={
              <ButtonLink to="/advertisements" variant="secondary" size="sm">
                {t('admin.viewAds')}
              </ButtonLink>
            }
          >
            {pendingAds.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 size={22} aria-hidden="true" />}
                title={t('admin.noPendingAds')}
                body=""
              />
            ) : (
              <ul className={styles.list}>
                {pendingAds.slice(0, 5).map((ad) => {
                  const src = ad.imageUrl ? resolveAssetUrl(ad.imageUrl) : null;
                  const storeName =
                    (locale === 'ar' ? ad.storeNameAr || ad.storeNameEn : ad.storeNameEn || ad.storeNameAr) ?? '';
                  return (
                    <li className={styles.listItem} key={ad.id}>
                      {src ? (
                        <SafeImage
                        className={styles.thumb}
                        src={src}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        fallback={
                          <span className={styles.thumbFallback} aria-hidden="true">
                            <Megaphone size={18} strokeWidth={1.7} />
                          </span>
                        }
                      />
                      ) : (
                        <span className={styles.thumbFallback} aria-hidden="true">
                          <Megaphone size={18} strokeWidth={1.7} />
                        </span>
                      )}
                      <div className={styles.listMain}>
                        <span className={styles.listTitle}>{ad.description || ad.id}</span>
                        <span className={styles.listMeta}>{storeName}</span>
                      </div>
                      <span className={`${styles.pill} ${styles.pillWarning}`}>
                        {t('admin.ads.statusPending')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <p>
              <Link to="/commission">{t('admin.nav.commission')}</Link>
              {' · '}
              <Clock3 size={13} strokeWidth={1.9} aria-hidden="true" />{' '}
              {t('admin.kpiOrdersSample', { count: formatNumber(orders.length, locale) })}
            </p>
          </SectionCard>
        </>
      )}
    </div>
  );
}
