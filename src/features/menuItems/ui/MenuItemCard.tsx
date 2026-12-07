import { useEffect, useState } from 'react';
import { Layers, Lock, Pencil, PlusCircle, Scale, UtensilsCrossed } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Badge, Switch } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import { resolveAssetUrl } from '../../../lib/api/media';
import { formatCurrency, formatNumber } from '../../../lib/format';
import { MENU_ITEM_MUTATION_PERMISSIONS } from '../api/menuItem.api';
import type { MenuItemData } from '../api/menuItem.types';
import styles from './MenuItemCard.module.css';

interface MenuItemCardProps {
  item: MenuItemData;
  onEdit: (item: MenuItemData) => void;
  onToggleActive?: (item: MenuItemData, nextActive: boolean) => void;
  toggling?: boolean;
}

export function MenuItemCard({
  item,
  onEdit,
  onToggleActive,
  toggling = false,
}: MenuItemCardProps) {
  const { t, locale } = useI18n();
  const [imageError, setImageError] = useState(false);

  const primaryName = locale === 'ar' ? item.nameAr || item.nameEn : item.nameEn || item.nameAr;
  const secondaryName = locale === 'ar' ? item.nameEn : item.nameAr;
  const showSecondaryName = secondaryName && secondaryName !== primaryName;

  const description =
    locale === 'ar'
      ? item.descriptionAr || item.descriptionEn
      : item.descriptionEn || item.descriptionAr;

  const imageSrc = resolveAssetUrl(item.imageUrl);
  useEffect(() => {
    setImageError(false);
  }, [imageSrc]);
  const canToggle = MENU_ITEM_MUTATION_PERMISSIONS.setActive && Boolean(onToggleActive);

  return (
    <article className={styles.card}>
      <div className={styles.media}>
        {imageSrc && !imageError ? (
          <img
            src={imageSrc}
            alt={primaryName}
            className={styles.image}
            loading="lazy"
            onError={() => setImageError(true)}
          />
        ) : (
          <span className={styles.fallback} aria-hidden="true">
            <UtensilsCrossed size={22} strokeWidth={1.6} />
          </span>
        )}
      </div>

      <div className={styles.body}>
        <div className={styles.topRow}>
          <div className={styles.titles}>
            <h3 className={styles.name}>{primaryName}</h3>
            {showSecondaryName && <p className={styles.secondaryName}>{secondaryName}</p>}
          </div>

          <Badge tone={item.isActive ? 'success' : 'neutral'} dot>
            {item.isActive ? t('categories.statusActive') : t('categories.statusHidden')}
          </Badge>
        </div>

        {description && <p className={styles.description}>{description}</p>}

        <div className={styles.pricingRow}>
          <span className={styles.price}>{formatCurrency(item.price, locale)}</span>
          {item.compareAtPrice !== null && (
            <span className={styles.compareAt}>
              {t('menuItems.compareAtLabel')}: {formatCurrency(item.compareAtPrice, locale)}
            </span>
          )}
        </div>

        <div className={styles.metaPills}>
          {item.isSoldByWeight && (
            <span className={styles.metaPill}>
              <Scale size={12} strokeWidth={1.8} aria-hidden="true" />
              {item.weight
                ? t('menuItems.weightSummary', {
                    min: formatNumber(item.weight.min, locale),
                    max: formatNumber(item.weight.max, locale),
                    step: formatNumber(item.weight.step, locale),
                  })
                : t('menuItems.soldByWeightBadge')}
            </span>
          )}
          {item.options.length > 0 && (
            <span className={styles.metaPill}>
              <Layers size={12} strokeWidth={1.8} aria-hidden="true" />
              {t('menuItems.optionsCount', { count: formatNumber(item.options.length, locale) })}
            </span>
          )}
          {item.addons.length > 0 && (
            <span className={styles.metaPill}>
              <PlusCircle size={12} strokeWidth={1.8} aria-hidden="true" />
              {t('menuItems.addonsCount', { count: formatNumber(item.addons.length, locale) })}
            </span>
          )}
        </div>

        <div className={styles.footer}>
          <div className={styles.statusControl}>
            <Switch
              checked={item.isActive}
              disabled={!canToggle || toggling}
              onChange={(next) => {
                if (canToggle && onToggleActive) {
                  onToggleActive(item, next);
                }
              }}
              label={
                canToggle
                  ? t('menuItems.toggleActiveAria', { name: primaryName })
                  : t('menuItems.setActiveBlockedShort')
              }
            />
            {!MENU_ITEM_MUTATION_PERMISSIONS.setActive && (
              <span className={styles.lockedHint} title={t('menuItems.setActiveBlockedReason')}>
                <Lock size={11} strokeWidth={2} aria-hidden="true" />
                {t('menuItems.setActiveBlockedShort')}
              </span>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<Pencil size={13} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => onEdit(item)}
          >
            {t('menuItems.editButton')}
          </Button>
        </div>
      </div>
    </article>
  );
}
