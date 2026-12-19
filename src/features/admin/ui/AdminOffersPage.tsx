import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSilentRefresh } from '../../../lib/hooks';
import { appCache } from '../../../lib/cache/swrCache';
import { cacheKeys, TTL } from '../../../lib/cache/policies';
import { BadgePercent, Plus, RefreshCw, TicketPercent, Trash2, Truck } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatNumber, formatPercent, formatShortDate } from '../../../lib/format';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input, Select } from '../../../components/ui/Field';
import { EmptyState, PageHeader } from '../../../components/ui/Panel';
import { SegmentedControl, Switch } from '../../../components/ui/Primitives';
import { StatCard } from '../../../components/ui/StatCard';
import {
  createOffer,
  deleteOffer,
  getAllStores,
  getOfferById,
  getOffers,
  updateOffer,
  type OfferSaveInput,
} from '../api/admin.api';
import {
  offerTitle,
  storeDisplayName,
  type AdminStore,
  type PlatformOffer,
} from '../domain/admin';
import styles from './Admin.module.css';

type RunningFilter = 'all' | 'running' | 'off';

const EMPTY_FORM = {
  storeId: '',
  titleAr: '',
  titleEn: '',
  discountPercentage: '10',
  isFreeDelivery: false,
  maxUsage: '',
  startDate: '',
  endDate: '',
  isActive: true,
};

function toInputValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIso(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/**
 * Platform offers — /api/Offer/* management for every store: discount
 * percentage and/or free delivery in a date window with a usage cap.
 * Checkout applies a running offer via `offerId` and the order then
 * carries `discountAmount`.
 */
export default function AdminOffersPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [offers, setOffers] = useState<PlatformOffer[]>([]);
  const [stores, setStores] = useState<AdminStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [storeFilter, setStoreFilter] = useState('all');
  const [runningFilter, setRunningFilter] = useState<RunningFilter>('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformOffer | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      // SWR-cached offers + stores — the 60s silent tick is free while fresh.
      const [offersPage, storesPage] = await Promise.all([
        appCache.revalidate(cacheKeys.offers('all'), () => getOffers({ pageSize: 100 }), {
          ttlMs: TTL.offers,
        }),
        appCache
          .revalidate(cacheKeys.stores('offers'), () => getAllStores({ pageSize: 100 }), {
            ttlMs: TTL.stores,
          })
          .catch(() => ({ items: [] as AdminStore[] })),
      ]);
      setOffers(offersPage.items);
      setStores(storesPage.items);
    } catch {
      if (!silent) toast(t('admin.loadError'), 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent 60s background refresh — cards and scroll stay put.
  useSilentRefresh(() => load(true), { paused: loading || dialogOpen || busyId !== null });

  const stats = useMemo(
    () => ({
      total: offers.length,
      running: offers.filter((offer) => offer.isRunning).length,
      freeDelivery: offers.filter((offer) => offer.isFreeDelivery).length,
    }),
    [offers],
  );

  const visible = useMemo(
    () =>
      offers.filter((offer) => {
        if (storeFilter !== 'all' && offer.storeId !== storeFilter) return false;
        if (runningFilter === 'running' && !offer.isRunning) return false;
        if (runningFilter === 'off' && offer.isRunning) return false;
        return true;
      }),
    [offers, storeFilter, runningFilter],
  );

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  };

  const openEdit = async (offer: PlatformOffer) => {
    setBusyId(offer.id);
    try {
      const fresh = await getOfferById(offer.id);
      setEditing(fresh);
      setForm({
        storeId: fresh.storeId ?? '',
        titleAr: fresh.titleAr ?? '',
        titleEn: fresh.titleEn ?? '',
        discountPercentage: String(fresh.discountPercentage),
        isFreeDelivery: fresh.isFreeDelivery,
        maxUsage: fresh.maxUsage === null ? '' : String(fresh.maxUsage),
        startDate: toInputValue(fresh.startDate),
        endDate: toInputValue(fresh.endDate),
        isActive: fresh.isActive,
      });
      setDialogOpen(true);
    } catch {
      toast(t('admin.offers.actionError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const buildInput = (): OfferSaveInput => ({
    titleAr: form.titleAr.trim(),
    titleEn: form.titleEn.trim() || form.titleAr.trim(),
    startDate: toIso(form.startDate),
    endDate: toIso(form.endDate),
    discountPercentage: Math.min(100, Math.max(0, Number(form.discountPercentage) || 0)),
    isFreeDelivery: form.isFreeDelivery,
    // Backend validation: maxUsage must be 1..100000 (0 rejected live).
    // Empty field = practical maximum, displayed as unlimited.
    maxUsage: Math.min(100000, Math.max(1, Math.floor(Number(form.maxUsage) || 100000))),
    isActive: form.isActive,
  });

  const save = async () => {
    if (!editing && form.storeId === '') return;
    if (form.titleAr.trim() === '' || form.startDate === '' || form.endDate === '') return;
    setBusy(true);
    try {
      if (editing) {
        await updateOffer(editing.id, buildInput());
        toast(t('admin.offers.updated'), 'success');
      } else {
        await createOffer(form.storeId, buildInput());
        toast(t('admin.offers.created'), 'success');
      }
      setDialogOpen(false);
      await load();
    } catch {
      toast(t('admin.offers.actionError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (offer: PlatformOffer) => {
    setBusyId(offer.id);
    try {
      await updateOffer(offer.id, {
        titleAr: offer.titleAr ?? '',
        titleEn: offer.titleEn ?? offer.titleAr ?? '',
        startDate: offer.startDate ?? new Date().toISOString(),
        endDate: offer.endDate ?? new Date().toISOString(),
        discountPercentage: offer.discountPercentage,
        isFreeDelivery: offer.isFreeDelivery,
        maxUsage: offer.maxUsage ?? 100000,
        isActive: !offer.isActive,
      });
      await load();
    } catch {
      toast(t('admin.offers.actionError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (offer: PlatformOffer) => {
    if (!window.confirm(t('admin.offers.deleteConfirm'))) return;
    setBusyId(offer.id);
    try {
      await deleteOffer(offer.id);
      toast(t('admin.offers.deleted'), 'success');
      await load();
    } catch {
      toast(t('admin.offers.actionError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const storeNameOf = (offer: PlatformOffer) =>
    (locale === 'ar' ? offer.storeNameAr || offer.storeNameEn : offer.storeNameEn || offer.storeNameAr) ??
    (offer.storeId ? stores.find((s) => s.id === offer.storeId) : undefined)?.nameAr ??
    '—';

  const windowPill = (offer: PlatformOffer) => {
    const now = Date.now();
    if (offer.isRunning)
      return <span className={`${styles.pill} ${styles.pillSuccess}`}>{t('admin.offers.running')}</span>;
    if (offer.startDate && new Date(offer.startDate).getTime() > now)
      return <span className={`${styles.pill} ${styles.pillWarning}`}>{t('admin.offers.scheduled')}</span>;
    return <span className={`${styles.pill} ${styles.pillMuted}`}>{t('admin.offers.ended')}</span>;
  };

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.offers.title')}
        description={t('admin.offers.subtitle')}
        actions={
          <>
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
              icon={<Plus size={15} strokeWidth={1.8} aria-hidden="true" />}
              onClick={openCreate}
            >
              {t('admin.offers.new')}
            </Button>
          </>
        }
      />

      <div className={styles.statsGrid}>
        <StatCard label={t('admin.offers.total')} value={formatNumber(stats.total, locale)} delta={0} icon={<TicketPercent size={18} strokeWidth={1.8} aria-hidden="true" />} tone="primary" />
        <StatCard label={t('admin.offers.runningNow')} value={formatNumber(stats.running, locale)} delta={0} icon={<BadgePercent size={18} strokeWidth={1.8} aria-hidden="true" />} tone="success" />
        <StatCard label={t('admin.offers.freeDeliveryCount')} value={formatNumber(stats.freeDelivery, locale)} delta={0} icon={<Truck size={18} strokeWidth={1.8} aria-hidden="true" />} tone="accent" />
      </div>

      <div className={styles.toolbar}>
        <Select
          label={t('admin.offers.selectStore')}
          value={storeFilter}
          onChange={(event) => setStoreFilter(event.target.value)}
          options={[
            { value: 'all', label: t('admin.offers.allStores') },
            ...stores.map((store) => ({ value: store.id, label: storeDisplayName(store, locale) })),
          ]}
        />
        <SegmentedControl<RunningFilter>
          size="sm"
          ariaLabel={t('admin.offers.runningNow')}
          value={runningFilter}
          onChange={setRunningFilter}
          options={[
            { value: 'all', label: t('admin.offers.filterAll') },
            { value: 'running', label: t('admin.offers.filterRunning') },
            { value: 'off', label: t('admin.offers.filterOff') },
          ]}
        />
      </div>

      {!loading && visible.length === 0 ? (
        <EmptyState icon={<TicketPercent size={22} aria-hidden="true" />} title={t('admin.offers.empty')} body="" />
      ) : (
        <ul className={styles.cardsGrid}>
          {visible.map((offer) => {
            const usagePercent =
              offer.maxUsage && offer.maxUsage > 0 && offer.maxUsage < 100000
                ? Math.min(100, Math.round((offer.usedCount / offer.maxUsage) * 100))
                : null;
            return (
              <li className={styles.entityCard} key={offer.id}>
                <div className={styles.cardTop}>
                  <span className={styles.logoFallback} aria-hidden="true">
                    <TicketPercent size={20} strokeWidth={1.7} />
                  </span>
                  <div className={styles.cardIdentity}>
                    <span className={styles.cardTitle}>{offerTitle(offer, locale)}</span>
                    <span className={styles.cardSub}>{storeNameOf(offer)}</span>
                  </div>
                  <span className={styles.amount}>{formatPercent(offer.discountPercentage, locale, { signDisplay: 'never' })}</span>
                </div>
                <div className={styles.cardPills}>
                  {windowPill(offer)}
                  <span className={`${styles.pill} ${offer.isActive ? styles.pillSuccess : styles.pillMuted}`}>
                    {offer.isActive ? t('admin.stores.active') : t('admin.stores.inactive')}
                  </span>
                  {offer.isFreeDelivery && (
                    <span className={`${styles.pill} ${styles.pillWarning}`}>
                      <Truck size={12} strokeWidth={1.9} aria-hidden="true" /> {t('admin.offers.freeDelivery')}
                    </span>
                  )}
                </div>
                <div className={styles.cardStats}>
                  <div className={styles.cardStat}>
                    <span className={styles.cardStatLabel}>{t('admin.offers.discount')}</span>
                    <span className={styles.cardStatValue}>{formatPercent(offer.discountPercentage, locale, { signDisplay: 'never' })}</span>
                  </div>
                  <div className={styles.cardStat}>
                    <span className={styles.cardStatLabel}>{t('admin.offers.used')} / {t('admin.offers.maxUsage')}</span>
                    <span className={styles.cardStatValue}>
                      {formatNumber(offer.usedCount, locale)} / {offer.maxUsage && offer.maxUsage < 100000 ? formatNumber(offer.maxUsage, locale) : t('admin.offers.unlimited')}
                    </span>
                  </div>
                  <div className={styles.cardStat}>
                    <span className={styles.cardStatLabel}>{t('admin.offers.startsAt')}</span>
                    <span className={styles.cardStatValue}>{offer.startDate ? formatShortDate(offer.startDate, locale) : '—'}</span>
                  </div>
                  <div className={styles.cardStat}>
                    <span className={styles.cardStatLabel}>{t('admin.offers.endsAt')}</span>
                    <span className={styles.cardStatValue}>{offer.endDate ? formatShortDate(offer.endDate, locale) : '—'}</span>
                  </div>
                </div>
                {usagePercent !== null && (
                  <div style={{ height: 6, borderRadius: 999, background: 'var(--surface-muted)', overflow: 'hidden' }} aria-hidden="true">
                    <div style={{ width: `${usagePercent}%`, height: '100%', background: 'var(--primary)' }} />
                  </div>
                )}
                <div className={styles.cardActions}>
                  <Switch checked={offer.isActive} label={offerTitle(offer, locale)} disabled={busyId === offer.id} onChange={() => void toggleActive(offer)} />
                  <Button variant="ghost" size="sm" loading={busyId === offer.id} onClick={() => void openEdit(offer)}>
                    {t('common.edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={busyId === offer.id}
                    icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />}
                    onClick={() => void remove(offer)}
                  >
                    {t('admin.ads.delete')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? t('common.edit') : t('admin.offers.new')}
        closeLabel={t('common.close')}
        size="lg"
      >
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>1</span>
            <span className={styles.formSectionTitle}>{t('admin.offers.stepStore')}</span>
          </div>
          <div className={styles.formGrid}>
            {!editing && (
              <Select
                label={t('admin.offers.selectStore')}
                value={form.storeId}
                onChange={(event) => setForm({ ...form, storeId: event.target.value })}
                options={[
                  { value: '', label: '—' },
                  ...stores.map((store) => ({ value: store.id, label: storeDisplayName(store, locale) })),
                ]}
              />
            )}
            <Input label={t('admin.offers.titleAr')} value={form.titleAr} onChange={(e) => setForm({ ...form, titleAr: e.target.value })} />
            <Input label={t('admin.offers.titleEn')} value={form.titleEn} onChange={(e) => setForm({ ...form, titleEn: e.target.value })} />
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>2</span>
            <span className={styles.formSectionTitle}>{t('admin.offers.stepDiscount')}</span>
          </div>
          <div className={styles.formGrid}>
            <Input label={t('admin.offers.discountPercentage')} type="number" min="0" max="100" value={form.discountPercentage} onChange={(e) => setForm({ ...form, discountPercentage: e.target.value })} />
            <div>
              <span className={styles.listTitle}>{t('admin.offers.freeDelivery')}</span>
              <Switch checked={form.isFreeDelivery} label={t('admin.offers.freeDelivery')} onChange={() => setForm({ ...form, isFreeDelivery: !form.isFreeDelivery })} />
            </div>
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>3</span>
            <span className={styles.formSectionTitle}>{t('admin.offers.stepSchedule')}</span>
          </div>
          <div className={styles.formGrid}>
            <Input label={t('admin.offers.startDate')} type="datetime-local" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            <Input label={t('admin.offers.endDate')} type="datetime-local" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            <Input label={t('admin.offers.maxUsage')} type="number" min="0" value={form.maxUsage} onChange={(e) => setForm({ ...form, maxUsage: e.target.value })} />
            <div>
              <span className={styles.listTitle}>{t('admin.stores.active')}</span>
              <Switch checked={form.isActive} label={t('admin.stores.active')} onChange={() => setForm({ ...form, isActive: !form.isActive })} />
            </div>
          </div>
        </section>
        <div className={styles.dialogActions}>
          <Button variant="ghost" onClick={() => setDialogOpen(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
