import { useCallback, useEffect, useMemo, useState } from 'react';
import { SafeImage } from '../../../components/ui/SafeImage';
import { useSilentRefresh } from '../../../lib/hooks';
import { CheckCircle2, Eye, ImagePlus, Megaphone, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { useToast } from '../../../components/feedback/ToastContext';
import { formatCurrency, formatNumber } from '../../../lib/format';
import { resolveAssetUrl } from '../../../lib/api/media';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input, Select, Textarea } from '../../../components/ui/Field';
import { EmptyState, PageHeader } from '../../../components/ui/Panel';
import { SegmentedControl, Switch } from '../../../components/ui/Primitives';
import {
  approveAdvertisement,
  createAdvertisement,
  deleteAdvertisement,
  getAdvertisementById,
  getAllAdvertisements,
  getAllStores,
  getStoreAdvertisementsAdmin,
  getStoreResource,
  setStoreResourceActive,
  setAdvertisementActive,
  uploadAdvertisementImage,
} from '../api/admin.api';
import {
  adDisplayStatus,
  mergeAdvertisements,
  storeDisplayName,
  type AdminAd,
  type AdminStore,
  type NamedEntry,
} from '../domain/admin';
import styles from './Admin.module.css';

type Filter = 'all' | 'pending' | 'live' | 'off';

/**
 * Advertisement approvals — the Super Admin gate. Owners submit ads for new
 * items/discounts; nothing is public until Approve succeeds here
 * (PUT /api/Advertisement/Approve/{id}, admin-only).
 */
export default function AdsReviewPage() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [ads, setAds] = useState<AdminAd[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [storeNames, setStoreNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  // Landing on the page shows EVERYTHING (live, off and pending) — the
  // admin asked to see all ads first, then filter if needed.
  const [filter, setFilter] = useState<Filter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [storesList, setStoresList] = useState<AdminStore[]>([]);
  const [storeItems, setStoreItems] = useState<NamedEntry[]>([]);
  const [adForm, setAdForm] = useState({
    storeId: '',
    menuItemId: '',
    description: '',
    imageUrl: '',
    durationHours: '24',
  });
  const [adActive, setAdActive] = useState(true);
  const [creating, setCreating] = useState(false);
  const [detailsAd, setDetailsAd] = useState<AdminAd | null>(null);

  const openCreate = async () => {
    try {
      const page = await getAllStores({ pageSize: 100 });
      setStoresList(page.items);
    } catch {
      setStoresList([]);
    }
    setCreateOpen(true);
  };

  useEffect(() => {
    if (!createOpen || adForm.storeId === '') return;
    let active = true;
    getStoreResource(adForm.storeId, 'menu-items')
      .then((rows) => {
        if (active) setStoreItems(rows);
      })
      .catch(() => {
        if (active) setStoreItems([]);
      });
    return () => {
      active = false;
    };
  }, [createOpen, adForm.storeId]);

  const handleAdImage = async (file: File | null) => {
    if (!file) return;
    try {
      const path = await uploadAdvertisementImage(file);
      if (path) {
        setAdForm((current) => ({ ...current, imageUrl: path }));
        toast(t('admin.imageUploaded'), 'success');
      } else {
        toast(t('admin.uploadFailed'), 'error');
      }
    } catch {
      toast(t('admin.uploadFailed'), 'error');
    }
  };

  const createAd = async () => {
    if (adForm.storeId === '' || adForm.menuItemId === '') return;
    setCreating(true);
    try {
      await createAdvertisement({
        imageUrl: adForm.imageUrl.trim() === '' ? null : adForm.imageUrl.trim(),
        description: adForm.description.trim(),
        storeId: adForm.storeId,
        menuItemId: adForm.menuItemId,
        durationHours: Number(adForm.durationHours) || 24,
        isActive: adActive,
      });
      toast(t('admin.ads.created'), 'success');
      setCreateOpen(false);
      await load();
    } catch {
      toast(t('admin.ads.actionError'), 'error');
    } finally {
      setCreating(false);
    }
  };

  const openDetails = async (ad: AdminAd) => {
    setDetailsAd(ad);
    try {
      setDetailsAd(await getAdvertisementById(ad.id));
    } catch {
      /* keep the list copy */
    }
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [adsPage, storesPage] = await Promise.all([
        getAllAdvertisements({ pageSize: 100 }),
        getAllStores({ pageSize: 100 }).catch(() => ({ items: [], total: null })),
      ]);
      // `GetAll` is the public feed: approved ads only — pending ads
      // submitted by owners never appear there (verified live). Pull
      // every store's pending queue from GetStoreAdvertisements and
      // merge it in, otherwise owners' ads can never be approved.
      const pendingLists = await Promise.all(
        storesPage.items.map((store) =>
          getStoreAdvertisementsAdmin(store.id, false).catch(() => [] as AdminAd[]),
        ),
      );
      setAds(mergeAdvertisements(adsPage.items, pendingLists.flat()));
      setLoadFailed(false);
      setStoreNames(
        new Map(storesPage.items.map((store) => [store.id.toLowerCase(), storeDisplayName(store, locale)])),
      );
    } catch {
      if (!silent) {
        setLoadFailed(true);
        toast(t('admin.loadError'), 'error');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [locale, t, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent 60s background refresh — new owner submissions show up on
  // their own; the review dialog (if open) is never disturbed.
  useSilentRefresh(() => load(true), { paused: loading || createOpen });

  const pendingCount = useMemo(() => ads.filter((ad) => adDisplayStatus(ad) === 'pending').length, [ads]);

  const visible = useMemo(() => {
    if (filter === 'all') return ads;
    if (filter === 'pending') return ads.filter((ad) => adDisplayStatus(ad) === 'pending');
    if (filter === 'live') return ads.filter((ad) => adDisplayStatus(ad) === 'live');
    return ads.filter((ad) => adDisplayStatus(ad) === 'approved-off');
  }, [ads, filter]);

  /**
   * Approving an ad must also switch ON its linked menu item. Promo
   * items are created INACTIVE by the owner flow and a customer tapping
   * an ad whose item is inactive lands on a product that does not open
   * (verified live: approved combo ad, inactive item, invisible in the
   * store's offers). Approval is the moment the offer goes public, so
   * activation happens here — not whenever the owner next opens their
   * dashboard. Returns false when activation failed.
   */
  const activateLinkedItem = async (ad: AdminAd): Promise<boolean> => {
    if (!ad.menuItemId) return true;
    try {
      await setStoreResourceActive('menu-items', ad.menuItemId, true);
      return true;
    } catch {
      return false;
    }
  };

  const approveAd = async (ad: AdminAd) => {
    setBusyId(ad.id);
    try {
      await approveAdvertisement(ad.id);
      const itemOk = await activateLinkedItem(ad);
      toast(
        t(itemOk ? 'admin.ads.approved' : 'admin.ads.approvedItemWarning'),
        itemOk ? 'success' : 'error',
      );
      await load();
    } catch {
      toast(t('admin.ads.approveError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const run = async (
    ad: AdminAd,
    action: () => Promise<void>,
    successKey: string,
    errorKey = 'admin.ads.actionError',
  ) => {
    setBusyId(ad.id);
    try {
      await action();
      toast(t(successKey as never), 'success');
      await load();
    } catch {
      toast(t(errorKey as never), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const statusPill = (ad: AdminAd) => {
    const status = adDisplayStatus(ad);
    if (status === 'pending')
      return <span className={`${styles.pill} ${styles.pillWarning}`}>{t('admin.ads.statusPending')}</span>;
    if (status === 'live')
      return <span className={`${styles.pill} ${styles.pillSuccess}`}>{t('admin.ads.statusLive')}</span>;
    return <span className={`${styles.pill} ${styles.pillMuted}`}>{t('admin.ads.statusOff')}</span>;
  };

  return (
    <div>
      <PageHeader
        eyebrow={t('admin.console')}
        title={t('admin.ads.title')}
        description={t('admin.ads.subtitle')}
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
              onClick={() => void openCreate()}
            >
              {t('admin.ads.new')}
            </Button>
          </>
        }
      />

      {pendingCount > 0 && (
        <p className={styles.banner} role="status">
          <Megaphone size={16} strokeWidth={1.9} aria-hidden="true" />
          {t('admin.ads.pendingBanner', { count: formatNumber(pendingCount, locale) })}
        </p>
      )}

      {loadFailed && (
        <p className={styles.banner} role="alert">
          <Megaphone size={16} strokeWidth={1.9} aria-hidden="true" />
          {t('admin.ads.loadFailed')}
        </p>
      )}

      <div className={styles.toolbar}>
        <SegmentedControl<Filter>
          size="sm"
          ariaLabel={t('admin.ads.title')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'pending', label: t('admin.ads.filterPending') },
            { value: 'live', label: t('admin.ads.filterLive') },
            { value: 'off', label: t('admin.ads.filterOff') },
            { value: 'all', label: t('admin.ads.filterAll') },
          ]}
        />
      </div>

      {!loading && visible.length === 0 ? (
        <EmptyState
          icon={<Megaphone size={22} aria-hidden="true" />}
          title={loadFailed ? t('admin.ads.loadFailed') : filter === 'pending' ? t('admin.ads.emptyPending') : t('admin.ads.empty')}
          body=""
        />
      ) : (
        <ul className={styles.list}>
          {visible.map((ad) => {
            const src = ad.imageUrl ? resolveAssetUrl(ad.imageUrl) : null;
            const storeName =
              (ad.storeId ? storeNames.get(ad.storeId.toLowerCase()) : undefined) ??
              (locale === 'ar' ? ad.storeNameAr || ad.storeNameEn : ad.storeNameEn || ad.storeNameAr) ??
              '—';
            const status = adDisplayStatus(ad);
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
                  <span className={styles.listMeta}>
                    {storeName}
                    {ad.durationHours !== null
                      ? ` · ${t('admin.ads.duration', { count: formatNumber(ad.durationHours, locale) })}`
                      : ''}
                  </span>
                  {ad.menuItemPrice !== null && (
                    <span className={styles.listMeta}>
                      {ad.menuItemCompareAtPrice !== null && ad.menuItemCompareAtPrice > ad.menuItemPrice ? (
                        <>
                          <s>{formatCurrency(ad.menuItemCompareAtPrice, locale)}</s>{' '}
                          <strong>{formatCurrency(ad.menuItemPrice, locale)}</strong>
                        </>
                      ) : (
                        <strong>{formatCurrency(ad.menuItemPrice, locale)}</strong>
                      )}
                    </span>
                  )}
                </div>
                {ad.menuItemPrice !== null &&
                  ad.menuItemCompareAtPrice !== null &&
                  ad.menuItemCompareAtPrice > ad.menuItemPrice && (
                    <span className={`${styles.pill} ${styles.pillSuccess}`}>
                      {t('admin.ads.offerBadge')} ·{' '}
                      {t('admin.ads.discount', {
                        percent: formatNumber(
                          Math.round(
                            ((ad.menuItemCompareAtPrice - ad.menuItemPrice) / ad.menuItemCompareAtPrice) * 100,
                          ),
                          locale,
                        ),
                      })}
                    </span>
                  )}
                {statusPill(ad)}
                {status === 'pending' ? (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busyId === ad.id}
                      icon={<CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />}
                      onClick={() => void approveAd(ad)}
                    >
                      {t('admin.ads.approve')}
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      loading={busyId === ad.id}
                      icon={<XCircle size={14} strokeWidth={2} aria-hidden="true" />}
                      onClick={() => {
                        // No Reject endpoint exists server-side — rejecting
                        // a pending ad is a delete (it never reaches users).
                        if (window.confirm(t('admin.ads.rejectConfirm'))) {
                          void run(ad, () => deleteAdvertisement(ad.id), 'admin.ads.rejected');
                        }
                      }}
                    >
                      {t('admin.ads.reject')}
                    </Button>
                  </>
                ) : (
                  <Switch
                    checked={ad.isActive}
                    label={ad.description || ad.id}
                    disabled={busyId === ad.id}
                    onChange={() =>
                      void run(
                        ad,
                        async () => {
                          await setAdvertisementActive(ad, !ad.isActive);
                          // Switching an ad back ON must re-open its item
                          // in the store too (best-effort; approval is
                          // the strict path with a warning toast).
                          if (!ad.isActive) await activateLinkedItem(ad);
                        },
                        'admin.ads.toggled',
                      )
                    }
                  />
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Eye size={14} strokeWidth={1.8} aria-hidden="true" />}
                  onClick={() => void openDetails(ad)}
                >
                  {t('common.view')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  loading={busyId === ad.id}
                  icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />}
                  onClick={() => {
                    if (window.confirm(t('admin.ads.deleteConfirm'))) {
                      void run(ad, () => deleteAdvertisement(ad.id), 'admin.ads.deleted');
                    }
                  }}
                >
                  {t('admin.ads.delete')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('admin.ads.createTitle')}
        closeLabel={t('common.close')}
        size="lg"
      >
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>1</span>
            <span className={styles.formSectionTitle}>{t('admin.steps.storeItem')}</span>
          </div>
          <div className={styles.formGrid}>
          <Select
            label={t('admin.ads.selectStore')}
            value={adForm.storeId}
            onChange={(e) => setAdForm({ ...adForm, storeId: e.target.value, menuItemId: '' })}
            options={[
              { value: '', label: '—' },
              ...storesList.map((store) => ({ value: store.id, label: storeDisplayName(store, locale) })),
            ]}
          />
          <Select
            label={t('admin.ads.selectItem')}
            value={adForm.menuItemId}
            onChange={(e) => setAdForm({ ...adForm, menuItemId: e.target.value })}
            options={[
              { value: '', label: '—' },
              ...storeItems.map((item) => ({ value: item.id, label: item.name ?? item.id })),
            ]}
          />
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>2</span>
            <span className={styles.formSectionTitle}>{t('admin.steps.adContent')}</span>
          </div>
          <div className={styles.formGrid}>
          <Textarea
            label={t('admin.ads.description')}
            value={adForm.description}
            onChange={(e) => setAdForm({ ...adForm, description: e.target.value })}
          />
          <div>
            <Input
              label={t('admin.ads.imageUrl')}
              value={adForm.imageUrl}
              onChange={(e) => setAdForm({ ...adForm, imageUrl: e.target.value })}
              placeholder="https://…"
            />
            <label className={styles.pill} style={{ cursor: 'pointer', marginTop: 8 }}>
              <ImagePlus size={13} strokeWidth={1.9} aria-hidden="true" />
              {t('admin.ads.image')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void handleAdImage(e.target.files?.[0] ?? null)}
              />
            </label>
            {adForm.imageUrl.trim() !== '' && resolveAssetUrl(adForm.imageUrl) && (
              <SafeImage className={styles.thumb} src={resolveAssetUrl(adForm.imageUrl) ?? ''} alt="" style={{ marginTop: 8 }} />
            )}
          </div>
          </div>
        </section>
        <section className={styles.formSection}>
          <div className={styles.formSectionHead}>
            <span className={styles.stepBadge}>3</span>
            <span className={styles.formSectionTitle}>{t('admin.steps.adSettings')}</span>
          </div>
          <div className={styles.formGrid}>
          <Select
            label={t('admin.ads.durationLabel')}
            value={adForm.durationHours}
            onChange={(e) => setAdForm({ ...adForm, durationHours: e.target.value })}
            options={[
              { value: '1', label: '1' },
              { value: '2', label: '2' },
              { value: '6', label: '6' },
              { value: '24', label: '24' },
              { value: '168', label: '168' },
            ]}
          />
          <div>
            <span className={styles.listTitle}>{t('admin.ads.activeNow')}</span>
            <Switch checked={adActive} label={t('admin.ads.activeNow')} onChange={() => setAdActive((v) => !v)} />
          </div>
          </div>
        </section>
        <div className={styles.dialogActions}>
          <Button variant="ghost" onClick={() => setCreateOpen(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={creating} onClick={() => void createAd()}>
            {t('common.save')}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={detailsAd !== null}
        onClose={() => setDetailsAd(null)}
        title={t('admin.ads.details')}
        closeLabel={t('common.close')}
      >
        {detailsAd && (
          <ul className={styles.list}>
            <li className={styles.listItem}>
              <div className={styles.listMain}>
                <span className={styles.listTitle}>{detailsAd.description || detailsAd.id}</span>
                <span className={styles.listMeta}>
                  {(detailsAd.storeId ? storeNames.get(detailsAd.storeId.toLowerCase()) : undefined) ?? detailsAd.storeId ?? '—'}
                </span>
              </div>
              {statusPill(detailsAd)}
            </li>
            <li className={styles.listItem}>
              <div className={styles.listMain}>
                <span className={styles.listTitle}>{t('admin.ads.selectItem')}</span>
                <span className={styles.listMeta}>{detailsAd.menuItemId ?? '—'}</span>
              </div>
              <div className={styles.listMain}>
                <span className={styles.listTitle}>{t('admin.ads.durationLabel')}</span>
                <span className={styles.listMeta}>
                  {detailsAd.durationHours === null ? '—' : formatNumber(detailsAd.durationHours, locale)}
                </span>
              </div>
            </li>
          </ul>
        )}
      </Dialog>
    </div>
  );
}
