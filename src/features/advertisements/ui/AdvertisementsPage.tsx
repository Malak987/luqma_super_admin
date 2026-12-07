import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgePercent,
  Check,
  Clock3,
  Hourglass,
  ImagePlus,
  Megaphone,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { formatCurrency, formatNumber } from '../../../lib/format';
import { resolveAssetUrl } from '../../../lib/api/media';
import { validateImageFile } from '../../../lib/api/upload';
import { Button } from '../../../components/ui/Button';
import { Input, Select, Textarea } from '../../../components/ui/Field';
import { EmptyState, PageHeader, Panel } from '../../../components/ui/Panel';
import { Badge } from '../../../components/ui/Primitives';
import { useToast } from '../../../components/feedback/ToastContext';
import { getMenuCategories } from '../../menuCategories/api/menuCategory.api';
import type { MenuCategoryData } from '../../menuCategories/api/menuCategory.types';
import { getStoreName } from '../../store/domain/store';
import { useStore } from '../../store/session/context';
import { formatCountdown } from '../../tables/domain/tableTimer';
import {
  createAdvertisement,
  createPromoMenuItem,
  deleteAdvertisement,
  getStoreAdvertisements,
  setPromoItemActive,
  updateAdvertisement,
  uploadAdvertisementImage,
} from '../api/advertisement.api';
import {
  advertisementDisplayStatus,
  advertisementRemainingMs,
  DURATION_PRESETS,
  isAdvertisementExpired,
  loadPromoSchedules,
  removePromoSchedule,
  savePromoSchedules,
  upsertPromoSchedule,
  type AdvertisementData,
} from '../domain/advertisement';
import styles from './AdvertisementsPage.module.css';

type PublishPhase = 'idle' | 'item' | 'ad' | 'done' | 'error';

const STEP_KEYS = ['ads.stepImage', 'ads.stepOffer', 'ads.stepDuration'] as const;

/**
 * Advertisements & promotions for the Owner's own restaurant.
 * Publishing flow (verified live against the API):
 *   1) ad image (Advertisement/UploadImage or a URL),
 *   2) ad text + a NEW promo menu item is created for the offer
 *      (POST /api/MenuItem/Create, created inactive and kept inactive),
 *   3) the ad is submitted (POST /api/Advertisement/Create) and waits for
 *      Super Admin approval — the Owner can never approve their own ad
 *      (`PUT /api/Advertisement/Approve/{id}` is admin-only, 403 live).
 * When the admin approves, PromoExpiryWatcher activates the promo item
 * automatically; when the duration ends (or the ad is switched off), the
 * item is deactivated again so the offer disappears from the menu.
 */
export default function AdvertisementsPage() {
  const { scope } = useStore();
  return <AdsContent key={scope ? `${scope.ownerId}:${scope.storeId}` : 'unverified'} />;
}

function AdsContent() {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const { scope, store } = useStore();

  const [ads, setAds] = useState<AdvertisementData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Wizard state
  const [step, setStep] = useState(1);
  const [imageUrl, setImageUrl] = useState('');
  const [imageUploading, setImageUploading] = useState(false);
  const [description, setDescription] = useState('');
  const [itemNameAr, setItemNameAr] = useState('');
  const [itemNameEn, setItemNameEn] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [price, setPrice] = useState('');
  const [compareAtPrice, setCompareAtPrice] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<MenuCategoryData[]>([]);
  const [durationHours, setDurationHours] = useState(24);
  const [phase, setPhase] = useState<PublishPhase>('idle');
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!scope) return;
    setLoading(true);
    setError(false);
    try {
      const [list, cats] = await Promise.all([
        getStoreAdvertisements(scope),
        getMenuCategories(scope, true).catch(() => [] as MenuCategoryData[]),
      ]);
      setAds(list);
      setCategories(cats);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const storeName = store ? getStoreName(store, locale) : null;
  const selectedCategory = categories.find((category) => category.id === categoryId) ?? null;
  const priceValue = Number(price);
  const compareValue = Number(compareAtPrice);
  const discountPercent =
    priceValue > 0 && compareValue > priceValue
      ? Math.round(((compareValue - priceValue) / compareValue) * 100)
      : null;

  // Only http/https or backend-relative image paths may proceed; other
  // schemes (javascript:, data:, protocol-relative) are rejected here and
  // again by resolveAssetUrl at render time.
  const trimmedImageUrl = imageUrl.trim();
  const imageSrc = resolveAssetUrl(trimmedImageUrl);
  const step1Valid = trimmedImageUrl !== '' && imageSrc !== null;
  const step2Valid =
    description.trim() !== '' &&
    itemNameAr.trim() !== '' &&
    priceValue > 0 &&
    selectedCategory !== null;

  const handleImageFile = async (file: File | undefined) => {
    if (!file || !scope) return;
    const problem = validateImageFile(file);
    if (problem) {
      toast(t(problem === 'too-large' ? 'upload.imageSizeError' : 'upload.imageTypeError'), 'error');
      return;
    }
    setImageUploading(true);
    try {
      const path = await uploadAdvertisementImage(scope, file);
      setImageUrl(path);
      toast(t('ads.imageUploaded'), 'success');
    } catch {
      toast(t('ads.imageUploadError'), 'error');
    } finally {
      setImageUploading(false);
    }
  };

  const publish = async () => {
    if (!scope || !selectedCategory) return;
    try {
      let itemId = createdItemId;
      if (!itemId) {
        setPhase('item');
        const created = await createPromoMenuItem(scope, selectedCategory, {
          nameAr: itemNameAr.trim(),
          nameEn: itemNameEn.trim() || itemNameAr.trim(),
          descriptionAr: itemDescription.trim() || null,
          descriptionEn: itemDescription.trim() || null,
          price: priceValue,
          compareAtPrice: compareValue > priceValue ? compareValue : null,
          imageUrl: imageUrl.trim(),
          isSoldByWeight: false,
          weightMin: null,
          weightMax: null,
          weightStep: null,
          isActive: false,
          options: [],
          addons: [],
        });
        itemId = created.id;
        setCreatedItemId(itemId);
      }
      // The promo item stays INACTIVE until the Super Admin approves the
      // ad; PromoExpiryWatcher switches it on automatically at approval.
      setPhase('ad');
      const ad = await createAdvertisement(scope, {
        imageUrl: imageUrl.trim(),
        description: description.trim(),
        menuItemId: itemId,
        durationHours,
        isActive: true,
      });

      savePromoSchedules(
        upsertPromoSchedule(loadPromoSchedules(), {
          storeId: scope.storeId,
          advertisementId: ad.id,
          menuItemId: itemId,
          endsAt: Date.now() + durationHours * 3_600_000,
          itemActivated: false,
        }),
      );
      setPhase('done');
      toast(t('ads.publishSuccess'), 'success');
      await load();
    } catch {
      setPhase('error');
      toast(t('ads.publishError'), 'error');
    }
  };

  const resetWizard = () => {
    setStep(1);
    setImageUrl('');
    setDescription('');
    setItemNameAr('');
    setItemNameEn('');
    setItemDescription('');
    setPrice('');
    setCompareAtPrice('');
    setCategoryId('');
    setDurationHours(24);
    setPhase('idle');
    setCreatedItemId(null);
  };

  const toggleAd = async (ad: AdvertisementData) => {
    if (!scope || !ad.menuItemId) return;
    setTogglingId(ad.id);
    try {
      const updated = await updateAdvertisement(scope, ad.id, {
        imageUrl: ad.imageUrl,
        description: ad.description,
        menuItemId: ad.menuItemId,
        durationHours: Math.max(1, ad.durationHours),
        isActive: !ad.isActive,
      });
      setAds((current) => current.map((item) => (item.id === ad.id ? updated : item)));
      // Keep the promo schedule in both directions: the watcher switches
      // the linked item on when the ad is approved+on, and off when the
      // ad is switched off or expires.
      if (updated.menuItemId) {
        const remaining = advertisementRemainingMs(updated);
        const existing = loadPromoSchedules().find(
          (item) => item.storeId === scope.storeId && item.advertisementId === updated.id,
        );
        savePromoSchedules(
          upsertPromoSchedule(loadPromoSchedules(), {
            storeId: scope.storeId,
            advertisementId: updated.id,
            menuItemId: updated.menuItemId,
            endsAt: Date.now() + (remaining ?? Math.max(1, updated.durationHours) * 3_600_000),
            itemActivated: existing?.itemActivated ?? false,
          }),
        );
      }
      toast(t('ads.toggleSuccess'), 'success');
    } catch {
      toast(t('ads.toggleError'), 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const removeAd = async (ad: AdvertisementData) => {
    if (!scope) return;
    try {
      const schedule = loadPromoSchedules().find(
        (item) => item.storeId === scope.storeId && item.advertisementId === ad.id,
      );
      await deleteAdvertisement(scope, ad.id);
      if (schedule?.itemActivated && ad.menuItemId) {
        await setPromoItemActive(scope, ad.menuItemId, false).catch(() => undefined);
      }
      savePromoSchedules(removePromoSchedule(loadPromoSchedules(), scope.storeId, ad.id));
      setAds((current) => current.filter((item) => item.id !== ad.id));
      setConfirmDeleteId(null);
      toast(t('ads.deleteSuccess'), 'success');
    } catch {
      toast(t('ads.deleteError'), 'error');
    }
  };

  const endsPreview = useMemo(() => {
    const ends = new Date(Date.now() + durationHours * 3_600_000);
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(ends);
  }, [durationHours, locale]);

  const publishing = phase === 'item' || phase === 'ad';
  const pendingCount = ads.filter(
    (ad) => advertisementDisplayStatus(ad, now) === 'pending',
  ).length;

  return (
    <div>
      <PageHeader
        eyebrow={t('orders.eyebrow')}
        title={t('ads.title')}
        description={t('ads.subtitle')}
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

      <div className={styles.infoNote} role="note">
        <Megaphone size={16} strokeWidth={1.8} aria-hidden="true" />
        <p>{t('ads.liveNote')}</p>
      </div>

      {/* ---------- Create wizard ---------- */}
      <Panel className={styles.wizard}>
        <div className={styles.wizardHead}>
          <h2 className={styles.panelTitle}>
            <Sparkles size={17} strokeWidth={1.8} aria-hidden="true" />
            {t('ads.createTitle')}
          </h2>
          <ol className={styles.stepper}>
            {STEP_KEYS.map((key, index) => {
              const stepNumber = index + 1;
              const state =
                stepNumber < step || phase === 'done'
                  ? 'done'
                  : stepNumber === step
                    ? 'current'
                    : 'todo';
              return (
                <li key={key} className={styles.step} data-state={state}>
                  <span className={styles.stepDot}>
                    {state === 'done' ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : stepNumber}
                  </span>
                  {t(key)}
                </li>
              );
            })}
          </ol>
        </div>

        {phase === 'done' ? (
          <div className={styles.successBox}>
            <span className={styles.successIcon}>
              <Check size={22} strokeWidth={2.4} aria-hidden="true" />
            </span>
            <h3>{t('ads.publishSuccess')}</h3>
            <p>{t('ads.publishSuccessBody', { date: endsPreview })}</p>
            <Button variant="secondary" onClick={resetWizard}>
              {t('ads.createAnother')}
            </Button>
          </div>
        ) : (
          <>
            {step === 1 && (
              <div className={styles.stepBody}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(event) => {
                    void handleImageFile(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className={styles.dropzone}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={imageUploading}
                >
                  {imageSrc ? (
                    <img
                      className={styles.previewImage}
                      src={imageSrc}
                      alt={t('ads.imagePreviewAlt')}
                    />
                  ) : (
                    <>
                      <ImagePlus size={30} strokeWidth={1.5} aria-hidden="true" />
                      <strong>{imageUploading ? t('ads.imageUploading') : t('ads.imageDrop')}</strong>
                      <span>{t('ads.imageHint')}</span>
                    </>
                  )}
                </button>
                <Input
                  label={t('ads.imageUrlLabel')}
                  value={imageUrl}
                  onChange={(event) => setImageUrl(event.target.value)}
                  placeholder="https://…"
                  dir="ltr"
                  error={
                    trimmedImageUrl !== '' && imageSrc === null
                      ? t('ads.imageUrlInvalid')
                      : undefined
                  }
                />
              </div>
            )}

            {step === 2 && (
              <div className={styles.stepBody}>
                <Textarea
                  label={t('ads.descriptionLabel')}
                  hint={t('ads.descriptionHint')}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={3}
                  placeholder={t('ads.descriptionPlaceholder')}
                />
                <div className={styles.offerBox}>
                  <h3 className={styles.offerTitle}>
                    <BadgePercent size={16} strokeWidth={1.8} aria-hidden="true" />
                    {t('ads.offerTitle')}
                  </h3>
                  <p className={styles.offerHint}>{t('ads.offerHint')}</p>
                  <div className={styles.formGrid}>
                    <Input
                      label={t('ads.itemNameAr')}
                      value={itemNameAr}
                      onChange={(event) => setItemNameAr(event.target.value)}
                      required
                    />
                    <Input
                      label={t('ads.itemNameEn')}
                      value={itemNameEn}
                      onChange={(event) => setItemNameEn(event.target.value)}
                    />
                    <Input
                      label={t('ads.itemPrice')}
                      type="number"
                      min="1"
                      value={price}
                      onChange={(event) => setPrice(event.target.value)}
                      required
                    />
                    <Input
                      label={t('ads.itemCompareAt')}
                      type="number"
                      min="0"
                      value={compareAtPrice}
                      onChange={(event) => setCompareAtPrice(event.target.value)}
                      hint={discountPercent ? t('ads.discountBadge', { percent: discountPercent }) : undefined}
                    />
                    <Select
                      label={t('ads.itemCategory')}
                      value={categoryId}
                      onChange={(event) => setCategoryId(event.target.value)}
                      options={[
                        { value: '', label: t('ads.itemCategoryPlaceholder') },
                        ...categories.map((category) => ({
                          value: category.id,
                          label: locale === 'ar' ? category.nameAr : category.nameEn,
                        })),
                      ]}
                    />
                    <Input
                      label={t('ads.itemDescription')}
                      value={itemDescription}
                      onChange={(event) => setItemDescription(event.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className={styles.stepBody}>
                <div className={styles.durationGrid} role="radiogroup" aria-label={t('ads.durationLabel')}>
                  {DURATION_PRESETS.map((preset) => (
                    <button
                      key={preset.hours}
                      type="button"
                      role="radio"
                      aria-checked={durationHours === preset.hours}
                      className={styles.durationCard}
                      data-active={durationHours === preset.hours || undefined}
                      onClick={() => setDurationHours(preset.hours)}
                    >
                      <Clock3 size={17} strokeWidth={1.8} aria-hidden="true" />
                      {t(preset.labelKey)}
                    </button>
                  ))}
                </div>

                <div className={styles.reviewCard}>
                  {imageSrc && (
                    <img
                      className={styles.reviewImage}
                      src={imageSrc}
                      alt=""
                    />
                  )}
                  <div className={styles.reviewCopy}>
                    <p className={styles.reviewAd} dir="auto">{description}</p>
                    <p className={styles.reviewItem} dir="auto">
                      {itemNameAr}
                      {priceValue > 0 && (
                        <>
                          {' '}· {formatCurrency(priceValue, locale)}
                          {compareValue > priceValue && (
                            <s className={styles.comparePrice}>{formatCurrency(compareValue, locale)}</s>
                          )}
                          {discountPercent && (
                            <Badge tone="accent">-{formatNumber(discountPercent, locale)}%</Badge>
                          )}
                        </>
                      )}
                    </p>
                    <p className={styles.reviewMeta}>
                      {t('ads.reviewEnds', { date: endsPreview })}
                    </p>
                    <p className={styles.reviewMeta}>{t('ads.reviewAutoStop')}</p>
                  </div>
                </div>

                {phase === 'error' && (
                  <p className={styles.publishError} role="alert">
                    {t('ads.publishError')}
                    {createdItemId ? ` ${t('ads.publishRetryNote')}` : ''}
                  </p>
                )}
              </div>
            )}

            <div className={styles.wizardFooter}>
              <Button
                variant="ghost"
                disabled={step === 1 || publishing}
                onClick={() => setStep((current) => Math.max(1, current - 1))}
              >
                {t('ads.back')}
              </Button>
              {step < 3 ? (
                <Button
                  disabled={(step === 1 && !step1Valid) || (step === 2 && !step2Valid)}
                  onClick={() => setStep((current) => current + 1)}
                >
                  {t('ads.next')}
                </Button>
              ) : (
                <Button
                  loading={publishing}
                  icon={<Megaphone size={15} strokeWidth={1.9} aria-hidden="true" />}
                  onClick={() => void publish()}
                >
                  {phase === 'item'
                    ? t('ads.phaseItem')
                    : phase === 'ad'
                      ? t('ads.phaseAd')
                      : t('ads.publish')}
                </Button>
              )}
            </div>
          </>
        )}
      </Panel>

      {/* ---------- Existing ads ---------- */}
      <h2 className={styles.listTitle}>{t('ads.listTitle')}</h2>
      {pendingCount > 0 && (
        <p className={styles.pendingBanner} role="status">
          <Hourglass size={15} strokeWidth={1.9} aria-hidden="true" />
          {t('ads.pendingBanner', { count: pendingCount })}
        </p>
      )}
      {error ? (
        <Panel>
          <EmptyState
            icon={<Megaphone size={22} aria-hidden="true" />}
            title={t('ads.loadError')}
            body=""
            action={
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                {t('store.retry')}
              </Button>
            }
          />
        </Panel>
      ) : loading && ads.length === 0 ? (
        <div className={styles.loadingGrid} aria-busy="true">
          {[0, 1].map((slot) => (
            <div className={styles.skeleton} key={slot} />
          ))}
          <span className="sr-only">{t('ads.loading')}</span>
        </div>
      ) : ads.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Megaphone size={22} aria-hidden="true" />}
            title={t('ads.empty')}
            body={t('ads.emptyBody')}
          />
        </Panel>
      ) : (
        <div className={styles.adsGrid}>
          {ads.map((ad) => {
            const remaining = advertisementRemainingMs(ad, now);
            const expired = isAdvertisementExpired(ad, now);
            const itemName =
              locale === 'ar'
                ? ad.menuItemNameAr || ad.menuItemNameEn
                : ad.menuItemNameEn || ad.menuItemNameAr;
            const displayStatus = advertisementDisplayStatus(ad, now);
            const adImageSrc = resolveAssetUrl(ad.imageUrl);
            return (
              <article className={styles.adCard} key={ad.id} data-expired={expired || undefined}>
                {adImageSrc && (
                  <img
                    className={styles.adImage}
                    src={adImageSrc}
                    alt={itemName ?? ''}
                    loading="lazy"
                  />
                )}
                <div className={styles.adBody}>
                  <div className={styles.adBadges}>
                    <Badge
                      tone={
                        displayStatus === 'live'
                          ? 'success'
                          : displayStatus === 'pending'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {displayStatus === 'pending'
                        ? t('ads.statusPending')
                        : displayStatus === 'live'
                          ? t('ads.statusLive')
                          : displayStatus === 'expired'
                            ? t('ads.statusExpired')
                            : t('ads.statusOff')}
                    </Badge>
                    {remaining !== null && displayStatus === 'live' && (
                      <span className={styles.remaining}>
                        <Clock3 size={12} strokeWidth={2} aria-hidden="true" />
                        {t('ads.remaining', { time: formatCountdown(remaining) })}
                      </span>
                    )}
                  </div>
                  {ad.description && (
                    <p className={styles.adDescription} dir="auto">{ad.description}</p>
                  )}
                  {itemName && (
                    <p className={styles.adItem} dir="auto">
                      {t('ads.linkedItem')}: {itemName}
                    </p>
                  )}
                  <div className={styles.adActions}>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={togglingId === ad.id}
                      disabled={!ad.menuItemId || expired || !ad.isApproved}
                      title={!ad.isApproved ? t('ads.pendingToggleHint') : undefined}
                      icon={
                        ad.isActive ? (
                          <Pause size={14} strokeWidth={1.9} aria-hidden="true" />
                        ) : (
                          <Play size={14} strokeWidth={1.9} aria-hidden="true" />
                        )
                      }
                      onClick={() => void toggleAd(ad)}
                    >
                      {ad.isActive ? t('ads.deactivate') : t('ads.activate')}
                    </Button>
                    {confirmDeleteId === ad.id ? (
                      <>
                        <Button variant="danger" size="sm" onClick={() => void removeAd(ad)}>
                          {t('ads.deleteConfirm')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteId(null)}>
                          {t('common.cancel')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />}
                        onClick={() => setConfirmDeleteId(ad.id)}
                      >
                        {t('ads.delete')}
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
