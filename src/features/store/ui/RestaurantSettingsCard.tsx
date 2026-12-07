import {
  AlertTriangle,
  Banknote,
  Clock,
  Image as ImageIcon,
  Info,
  MapPin,
  Phone,
  RefreshCw,
  Tag,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { SectionCard } from '../../../components/ui/Panel';
import { Badge } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import type { TranslationKey } from '../../../i18n/en';
import { ApiError } from '../../../lib/api/errors';
import { resolveAssetUrl } from '../../../lib/api/media';
import { formatCurrency, formatNumber } from '../../../lib/format';
import { formatCoordinate, isValidCoordinates } from '../../../lib/map/maplibreConfig';
import {
  formatStoreTime,
  getStoreCuisineName,
  getStoreDescription,
  getStoreMainCategory,
  getStoreName,
} from '../domain/store';
import { useStore } from '../session/context';
import { StoreLogo } from './StoreLogo';
import styles from './RestaurantSettingsCard.module.css';

function errorMessageKeys(error: unknown) {
  if (error instanceof ApiError) {
    if (error.kind === 'forbidden' || error.kind === 'ownership-unverified') {
      return {
        title: 'store.forbiddenTitle' as const,
        body: 'store.forbiddenBody' as const,
      };
    }
    if (error.status === 404) {
      return {
        title: 'store.notFoundTitle' as const,
        body: 'store.notFoundBody' as const,
      };
    }
  }
  return {
    title: 'store.loadErrorTitle' as const,
    body: 'store.loadErrorBody' as const,
  };
}

function priceLevelKey(level: number | null): TranslationKey | null {
  if (level === 1) return 'store.priceLevel1';
  if (level === 2) return 'store.priceLevel2';
  if (level === 3) return 'store.priceLevel3';
  return null;
}

/**
 * Strictly read-only Owner restaurant details card backed by
 * GET /api/Store/GetById/{id} through `useStore()`.
 * Never exposes internal IDs, edit controls, icon uploads, or Store mutations.
 */
export function RestaurantSettingsCard() {
  const { t, locale } = useI18n();
  const { store, status, error, reload } = useStore();

  if (status === 'loading' || status === 'idle') {
    return (
      <SectionCard
        title={t('settings.restaurantTitle')}
        subtitle={t('settings.restaurantSubtitle')}
        className={styles.card}
      >
        <div className={styles.loading} aria-busy="true" aria-label={t('store.loading')}>
          <span className={styles.skeletonAvatar} />
          <span className={styles.skeletonLine} />
          <span className={styles.skeletonLineShort} />
        </div>
      </SectionCard>
    );
  }

  if (status === 'error' || !store) {
    const keys = errorMessageKeys(error);
    return (
      <SectionCard
        title={t('settings.restaurantTitle')}
        subtitle={t('settings.restaurantSubtitle')}
        className={styles.card}
      >
        <div className={styles.loadError} role="alert">
          <span className={styles.errorIcon} aria-hidden="true">
            <AlertTriangle size={18} strokeWidth={1.8} />
          </span>
          <div>
            <p className={styles.errorTitle}>{t(keys.title)}</p>
            <p className={styles.errorBody}>{t(keys.body)}</p>
          </div>
        </div>
        <div className={styles.errorActions}>
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void reload()}
          >
            {t('store.retry')}
          </Button>
        </div>
      </SectionCard>
    );
  }

  const name = getStoreName(store, locale);
  const description = getStoreDescription(store, locale);
  const mainCategory = getStoreMainCategory(store, locale);
  const cuisineLabels = store.cuisines
    .map((cuisine) => getStoreCuisineName(cuisine, locale))
    .filter((label): label is string => label !== null && label.trim().length > 0);
  const openFormatted = formatStoreTime(store.openTime, locale);
  const closeFormatted = formatStoreTime(store.closeTime, locale);
  const resolvedPriceKey = priceLevelKey(store.priceLevel);
  const savedCoords = isValidCoordinates(store.latitude, store.longitude)
    ? { latitude: store.latitude!, longitude: store.longitude! }
    : null;
  const galleryPreviewUrls = store.images
    .map((url) => resolveAssetUrl(url))
    .filter((url): url is string => url !== null);

  return (
    <SectionCard
      title={t('settings.restaurantTitle')}
      subtitle={t('settings.restaurantSubtitle')}
      className={styles.card}
      action={
        <div className={styles.headerActions}>
          <Badge tone="neutral">{t('store.managedByAdminBadge')}</Badge>
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void reload()}
          >
            {t('store.refresh')}
          </Button>
        </div>
      }
    >
      <div className={styles.readOnlyView}>
        <div className={styles.storeHead}>
          <StoreLogo name={name} iconUrl={store.iconUrl} size="lg" />
          <div className={styles.storeCopy}>
            <p className={styles.storeName} dir="auto">
              {name}
            </p>
            <div className={styles.badges}>
              <Badge tone={store.isActive ? 'success' : 'neutral'} dot>
                {store.isActive ? t('store.statusActive') : t('store.statusInactive')}
              </Badge>
              {store.isOpenNow !== null && (
                <Badge tone={store.isOpenNow ? 'info' : 'warning'} dot>
                  {store.isOpenNow ? t('store.statusOpen') : t('store.statusClosed')}
                </Badge>
              )}
              {resolvedPriceKey && <Badge tone="accent">{t(resolvedPriceKey)}</Badge>}
            </div>
            {description && (
              <p className={styles.storeDescription} dir="auto">
                {description}
              </p>
            )}
          </div>
        </div>

        <div className={styles.detailsGrid}>
          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <Tag size={15} strokeWidth={1.8} />
            </span>
            <div>
              <p className={styles.scopeLabel}>{t('store.mainCategory')}</p>
              <p className={styles.scopeValue} dir="auto">
                {mainCategory ?? t('store.notProvided')}
              </p>
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <Phone size={15} strokeWidth={1.8} />
            </span>
            <div>
              <p className={styles.scopeLabel}>{t('store.phone')}</p>
              <p className={styles.scopeValue} dir="ltr">
                {store.phoneNumber ?? t('store.notProvided')}
              </p>
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <MapPin size={15} strokeWidth={1.8} />
            </span>
            <div>
              <p className={styles.scopeLabel}>{t('store.address')}</p>
              <p className={styles.scopeValue} dir="auto">
                {store.address ?? t('store.notProvided')}
              </p>
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <Clock size={15} strokeWidth={1.8} />
            </span>
            <div>
              <p className={styles.scopeLabel}>{t('store.hours')}</p>
              <p className={styles.scopeValue}>
                {openFormatted && closeFormatted
                  ? `${openFormatted} — ${closeFormatted}`
                  : t('store.notProvided')}
              </p>
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <Truck size={15} strokeWidth={1.8} />
            </span>
            <div>
              <p className={styles.scopeLabel}>{t('store.fieldDeliveryTime')}</p>
              <p className={styles.scopeValue}>
                {store.deliveryTimeMinutes !== null && store.deliveryTimeMinutes > 0
                  ? t('store.deliveryTime', {
                      minutes: formatNumber(store.deliveryTimeMinutes, locale),
                    })
                  : t('store.notProvided')}
              </p>
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <Banknote size={15} strokeWidth={1.8} />
            </span>
            <div>
              <p className={styles.scopeLabel}>{t('store.deliveryFee')}</p>
              <p className={styles.scopeValue}>
                {store.deliveryFee !== null
                  ? store.deliveryFee === 0
                    ? t('store.freeDelivery')
                    : formatCurrency(store.deliveryFee, locale)
                  : t('store.notProvided')}
              </p>
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <UtensilsCrossed size={15} strokeWidth={1.8} />
            </span>
            <div className={styles.detailContent}>
              <p className={styles.scopeLabel}>{t('store.fieldCuisines')}</p>
              {cuisineLabels.length > 0 ? (
                <div className={styles.cuisineTags}>
                  {cuisineLabels.map((label, index) => (
                    <Badge key={`${label}-${index}`} tone="neutral">
                      {label}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className={styles.scopeValue}>{t('store.cuisinesEmpty')}</p>
              )}
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <MapPin size={15} strokeWidth={1.8} />
            </span>
            <div className={styles.detailContent}>
              <p className={styles.scopeLabel}>{t('store.fieldLocation')}</p>
              {savedCoords ? (
                <p className={styles.scopeValue} dir="ltr">
                  {formatCoordinate(savedCoords.latitude)}, {formatCoordinate(savedCoords.longitude)}
                </p>
              ) : (
                <p className={styles.scopeValue}>{t('store.locationNotSet')}</p>
              )}
            </div>
          </div>

          <div className={styles.detailRow}>
            <span className={styles.scopeRowIcon} aria-hidden="true">
              <ImageIcon size={15} strokeWidth={1.8} />
            </span>
            <div className={styles.detailContent}>
              <p className={styles.scopeLabel}>{t('store.fieldGallery')}</p>
              {galleryPreviewUrls.length > 0 ? (
                <div className={styles.galleryStrip}>
                  {galleryPreviewUrls.slice(0, 5).map((url, idx) => (
                    <img
                      key={`${url}-${idx}`}
                      src={url}
                      alt=""
                      className={styles.galleryThumb}
                      loading="lazy"
                    />
                  ))}
                </div>
              ) : (
                <p className={styles.scopeValue}>{t('store.galleryEmpty')}</p>
              )}
            </div>
          </div>
        </div>

        <p className={styles.contractNote}>
          <Info size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>{t('store.readOnlyNote')}</span>
        </p>
      </div>
    </SectionCard>
  );
}
