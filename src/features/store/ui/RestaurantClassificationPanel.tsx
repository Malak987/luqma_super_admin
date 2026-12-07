import { Tag, UtensilsCrossed } from 'lucide-react';
import { Panel } from '../../../components/ui/Panel';
import { Badge } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import { getStoreCuisineName, getStoreMainCategory } from '../domain/store';
import { useStore } from '../session/context';
import styles from './RestaurantClassificationPanel.module.css';

/**
 * Displays ONLY the MainCategory and Cuisines linked to the authenticated
 * Owner's restaurant via `useStore()`. Strictly read-only — never loads global
 * catalogs or exposes mutation controls.
 */
export function RestaurantClassificationPanel() {
  const { t, locale } = useI18n();
  const { store, status } = useStore();

  const mainCategory = store ? getStoreMainCategory(store, locale) : null;
  const cuisineLabels = store
    ? store.cuisines
        .map((cuisine) => getStoreCuisineName(cuisine, locale))
        .filter((label): label is string => label !== null && label.trim().length > 0)
    : [];

  return (
    <Panel className={styles.panel}>
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>{t('categories.classificationTitle')}</h2>
          <p className={styles.subtitle}>{t('categories.classificationSubtitle')}</p>
        </div>
        <Badge tone="neutral">{t('categories.readOnlyBadge')}</Badge>
      </div>

      {status === 'loading' || status === 'idle' ? (
        <p className={styles.stateNote} aria-busy="true">
          {t('categories.classificationLoading')}
        </p>
      ) : status === 'error' || !store ? (
        <p className={styles.stateNote}>{t('categories.classificationUnavailable')}</p>
      ) : (
        <div className={styles.grid}>
          <div className={styles.item}>
            <span className={styles.icon} aria-hidden="true">
              <Tag size={15} strokeWidth={1.8} />
            </span>
            <div className={styles.content}>
              <p className={styles.label}>{t('categories.mainCategoryLabel')}</p>
              {mainCategory ? (
                <div className={styles.tags}>
                  <Badge tone="accent">{mainCategory}</Badge>
                </div>
              ) : (
                <p className={styles.emptyValue}>{t('categories.classificationMissing')}</p>
              )}
            </div>
          </div>

          <div className={styles.item}>
            <span className={styles.icon} aria-hidden="true">
              <UtensilsCrossed size={15} strokeWidth={1.8} />
            </span>
            <div className={styles.content}>
              <p className={styles.label}>{t('categories.cuisinesLabel')}</p>
              {cuisineLabels.length > 0 ? (
                <div className={styles.tags}>
                  {cuisineLabels.map((label, index) => (
                    <Badge key={`${label}-${index}`} tone="neutral">
                      {label}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className={styles.emptyValue}>{t('categories.cuisinesEmpty')}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
