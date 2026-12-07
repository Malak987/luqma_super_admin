import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Lock,
  Plus,
  Trash2,
  Upload,
  UtensilsCrossed,
} from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input, Textarea } from '../../../components/ui/Field';
import formStyles from '../../../components/ui/Form.module.css';
import { Switch } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import { resolveAssetUrl } from '../../../lib/api/media';
import type { MenuCategoryData } from '../../menuCategories/api/menuCategory.types';
import {
  MENU_ITEM_LIMITS,
  MENU_ITEM_MUTATION_PERMISSIONS,
} from '../api/menuItem.api';
import type { MenuItemData, MenuItemInput } from '../api/menuItem.types';
import {
  createEmptyAddonRow,
  createEmptyOptionRow,
  createMenuItemFormValues,
  toMenuItemInput,
  validateMenuItemForm,
  type MenuItemFieldErrorCode,
  type MenuItemFormErrors,
  type MenuItemFormValues,
} from '../domain/menuItemForm';
import styles from './MenuItemFormDialog.module.css';

interface MenuItemFormDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  category: MenuCategoryData | null;
  item: MenuItemData | null;
  onClose: () => void;
  onSubmit: (input: MenuItemInput) => Promise<void>;
}

const ERROR_MESSAGE_KEY = {
  nameArRequired: 'menuItems.errNameArRequired',
  nameArMaxLength: 'menuItems.errNameMaxLength',
  nameEnRequired: 'menuItems.errNameEnRequired',
  nameEnMaxLength: 'menuItems.errNameMaxLength',
  descriptionMaxLength: 'menuItems.errDescriptionMaxLength',
  priceInvalid: 'menuItems.errPriceInvalid',
  compareAtPriceInvalid: 'menuItems.errCompareAtInvalid',
  imageUrlInvalid: 'menuItems.errImageUrlInvalid',
  weightMinInvalid: 'menuItems.errWeightMinInvalid',
  weightMaxInvalid: 'menuItems.errWeightMaxInvalid',
  weightStepInvalid: 'menuItems.errWeightStepInvalid',
  optionsLimit: 'menuItems.errOptionsLimit',
  optionsInvalid: 'menuItems.errOptionsInvalid',
  addonsLimit: 'menuItems.errAddonsLimit',
  addonsInvalid: 'menuItems.errAddonsInvalid',
} as const satisfies Record<MenuItemFieldErrorCode, string>;

export function MenuItemFormDialog({
  open,
  mode,
  category,
  item,
  onClose,
  onSubmit,
}: MenuItemFormDialogProps) {
  const { t, locale } = useI18n();
  const formId = useId();
  const rowSeqRef = useRef(1);
  const submittingRef = useRef(false);

  const [values, setValues] = useState<MenuItemFormValues>(() =>
    createMenuItemFormValues(item),
  );
  const [errors, setErrors] = useState<MenuItemFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      return;
    }
    setValues(createMenuItemFormValues(mode === 'edit' ? item : null));
    setErrors({});
    setSubmitError(null);
    setSubmitting(false);
    setPreviewError(false);
    submittingRef.current = false;
  }, [open, mode, item]);

  const mutationEnabled =
    mode === 'create'
      ? MENU_ITEM_MUTATION_PERMISSIONS.create
      : MENU_ITEM_MUTATION_PERMISSIONS.update;

  const categoryLabel = category
    ? locale === 'ar'
      ? category.nameAr || category.nameEn
      : category.nameEn || category.nameAr
    : '';

  const previewUrl = resolveAssetUrl(values.imageUrl);

  const errorText = (code?: MenuItemFieldErrorCode): string | undefined => {
    if (!code) return undefined;
    return t(ERROR_MESSAGE_KEY[code]);
  };

  const clearError = (key: keyof MenuItemFormErrors) => {
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
    setSubmitError(null);
  };

  const handleAddOption = () => {
    if (values.options.length >= MENU_ITEM_LIMITS.maxOptions) {
      return;
    }
    const key = `opt-new-${rowSeqRef.current++}`;
    setValues((prev) => ({
      ...prev,
      options: [...prev.options, createEmptyOptionRow(key)],
    }));
    clearError('options');
  };

  const handleRemoveOption = (key: string) => {
    setValues((prev) => ({
      ...prev,
      options: prev.options.filter((row) => row.key !== key),
    }));
    clearError('options');
  };

  const handleAddAddon = () => {
    if (values.addons.length >= MENU_ITEM_LIMITS.maxAddons) {
      return;
    }
    const key = `addon-new-${rowSeqRef.current++}`;
    setValues((prev) => ({
      ...prev,
      addons: [...prev.addons, createEmptyAddonRow(key)],
    }));
    clearError('addons');
  };

  const handleRemoveAddon = (key: string) => {
    setValues((prev) => ({
      ...prev,
      addons: prev.addons.filter((row) => row.key !== key),
    }));
    clearError('addons');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!mutationEnabled || submittingRef.current) {
      return;
    }

    const nextErrors = validateMenuItemForm(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      await onSubmit(toMenuItemInput(values));
    } catch (err) {
      // Preserve all user-entered form values on failure so nothing is lost.
      const message =
        err instanceof Error && err.message ? err.message : t('menuItems.saveError');
      setSubmitError(message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const title = mode === 'create' ? t('menuItems.createTitle') : t('menuItems.editTitle');

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!submitting) {
          onClose();
        }
      }}
      title={title}
      description={
        categoryLabel ? t('menuItems.dialogCategoryContext', { category: categoryLabel }) : undefined
      }
      closeLabel={t('dialog.close')}
      size="lg"
      footer={
        <>
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={submitting}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!mutationEnabled || submitting}
          >
            {mode === 'create' ? t('menuItems.createSubmit') : t('menuItems.editSubmit')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className={styles.form} noValidate>
        {mode === 'edit' && !MENU_ITEM_MUTATION_PERMISSIONS.update && (
          <div className={styles.blockedNotice} role="status">
            <Lock size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{t('menuItems.updateBlockedReason')}</span>
          </div>
        )}

        {submitError && (
          <div className={styles.errorBanner} role="alert">
            <AlertCircle size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Basic Details */}
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('menuItems.sectionBasic')}</h3>
          <div className={styles.twoCol}>
            <Input
              id="item-name-ar"
              label={t('menuItems.fieldNameAr')}
              required
              dir="rtl"
              value={values.nameAr}
              maxLength={MENU_ITEM_LIMITS.maxNameLength}
              disabled={submitting}
              error={errorText(errors.nameAr)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, nameAr: e.target.value }));
                clearError('nameAr');
              }}
            />

            <Input
              id="item-name-en"
              label={t('menuItems.fieldNameEn')}
              required
              dir="ltr"
              value={values.nameEn}
              maxLength={MENU_ITEM_LIMITS.maxNameLength}
              disabled={submitting}
              error={errorText(errors.nameEn)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, nameEn: e.target.value }));
                clearError('nameEn');
              }}
            />
          </div>

          <div className={styles.twoCol}>
            <Textarea
              id="item-desc-ar"
              label={t('menuItems.fieldDescriptionAr')}
              dir="rtl"
              rows={2}
              value={values.descriptionAr}
              maxLength={MENU_ITEM_LIMITS.maxDescriptionLength}
              disabled={submitting}
              error={errorText(errors.descriptionAr)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, descriptionAr: e.target.value }));
                clearError('descriptionAr');
              }}
            />

            <Textarea
              id="item-desc-en"
              label={t('menuItems.fieldDescriptionEn')}
              dir="ltr"
              rows={2}
              value={values.descriptionEn}
              maxLength={MENU_ITEM_LIMITS.maxDescriptionLength}
              disabled={submitting}
              error={errorText(errors.descriptionEn)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, descriptionEn: e.target.value }));
                clearError('descriptionEn');
              }}
            />
          </div>
        </section>

        {/* Pricing & Media */}
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t('menuItems.sectionPricingMedia')}</h3>
          <div className={styles.twoCol}>
            <Input
              id="item-price"
              label={t('menuItems.fieldPrice')}
              type="number"
              inputMode="decimal"
              step="any"
              min="0.01"
              required
              dir="ltr"
              value={values.price}
              disabled={submitting}
              error={errorText(errors.price)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, price: e.target.value }));
                clearError('price');
              }}
            />

            <Input
              id="item-compare-at"
              label={t('menuItems.fieldCompareAtPrice')}
              hint={t('menuItems.compareAtHint')}
              type="number"
              inputMode="decimal"
              step="any"
              min="0.01"
              dir="ltr"
              value={values.compareAtPrice}
              disabled={submitting}
              error={errorText(errors.compareAtPrice)}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, compareAtPrice: e.target.value }));
                clearError('compareAtPrice');
              }}
            />
          </div>

          <div className={styles.imageRow}>
            <div className={styles.imagePreview}>
              {previewUrl && !previewError ? (
                <img
                  src={previewUrl}
                  alt={values.nameAr || values.nameEn || t('menuItems.fieldImageUrl')}
                  className={styles.previewImg}
                  onError={() => setPreviewError(true)}
                />
              ) : (
                <UtensilsCrossed size={20} strokeWidth={1.6} aria-hidden="true" />
              )}
            </div>

            <div className={styles.imageControls}>
              <Input
                id="item-image-url"
                label={t('menuItems.fieldImageUrl')}
                type="url"
                dir="ltr"
                placeholder="https://..."
                value={values.imageUrl}
                maxLength={MENU_ITEM_LIMITS.maxImageUrlLength}
                disabled={submitting}
                error={errorText(errors.imageUrl)}
                onChange={(e) => {
                  setPreviewError(false);
                  setValues((prev) => ({ ...prev, imageUrl: e.target.value }));
                  clearError('imageUrl');
                }}
              />

              <div className={styles.uploadDisabledRow}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={<Upload size={13} strokeWidth={1.8} aria-hidden="true" />}
                  disabled={!MENU_ITEM_MUTATION_PERMISSIONS.uploadIcon}
                >
                  {t('menuItems.uploadImageButton')}
                </Button>
                <span className={styles.uploadNote}>
                  {t('menuItems.uploadDisabledReason')}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Weight Configuration */}
        <section className={styles.section}>
          <div className={styles.switchHeader}>
            <div>
              <h3 className={styles.sectionTitle}>{t('menuItems.sectionWeight')}</h3>
              <p className={styles.sectionSub}>{t('menuItems.weightHint')}</p>
            </div>
            <Switch
              checked={values.isSoldByWeight}
              disabled={submitting}
              onChange={(checked) => {
                setValues((prev) => ({ ...prev, isSoldByWeight: checked }));
                setErrors((prev) => ({
                  ...prev,
                  weightMin: undefined,
                  weightMax: undefined,
                  weightStep: undefined,
                }));
              }}
              label={t('menuItems.fieldSoldByWeight')}
            />
          </div>

          {values.isSoldByWeight && (
            <div className={styles.threeCol}>
              <Input
                id="item-weight-min"
                label={t('menuItems.fieldWeightMin')}
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                required
                dir="ltr"
                value={values.weightMin}
                disabled={submitting}
                error={errorText(errors.weightMin)}
                onChange={(e) => {
                  setValues((prev) => ({ ...prev, weightMin: e.target.value }));
                  clearError('weightMin');
                }}
              />

              <Input
                id="item-weight-max"
                label={t('menuItems.fieldWeightMax')}
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                required
                dir="ltr"
                value={values.weightMax}
                disabled={submitting}
                error={errorText(errors.weightMax)}
                onChange={(e) => {
                  setValues((prev) => ({ ...prev, weightMax: e.target.value }));
                  clearError('weightMax');
                }}
              />

              <Input
                id="item-weight-step"
                label={t('menuItems.fieldWeightStep')}
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                required
                dir="ltr"
                value={values.weightStep}
                disabled={submitting}
                error={errorText(errors.weightStep)}
                onChange={(e) => {
                  setValues((prev) => ({ ...prev, weightStep: e.target.value }));
                  clearError('weightStep');
                }}
              />
            </div>
          )}
        </section>

        {/* Explicit Options (no invented presets) */}
        <section className={styles.section}>
          <div className={styles.sectionHeaderRow}>
            <div>
              <h3 className={styles.sectionTitle}>{t('menuItems.sectionOptions')}</h3>
              <p className={styles.sectionSub}>{t('menuItems.optionsHint')}</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<Plus size={13} strokeWidth={2} aria-hidden="true" />}
              disabled={submitting || values.options.length >= MENU_ITEM_LIMITS.maxOptions}
              onClick={handleAddOption}
            >
              {t('menuItems.addOption')}
            </Button>
          </div>

          {errors.options && (
            <p className={formStyles.error} role="alert">
              {errorText(errors.options)}
            </p>
          )}

          {values.options.length > 0 && (
            <div className={styles.rowsList}>
              {values.options.map((opt, index) => (
                <div key={opt.key} className={styles.optionRow}>
                  <input
                    className={styles.rowInput}
                    dir="rtl"
                    placeholder={t('menuItems.optionNameArPlaceholder')}
                    aria-label={`${t('menuItems.optionNameArPlaceholder')} ${index + 1}`}
                    value={opt.nameAr}
                    maxLength={MENU_ITEM_LIMITS.maxOptionNameLength}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        options: prev.options.map((row) =>
                          row.key === opt.key ? { ...row, nameAr: val } : row,
                        ),
                      }));
                      clearError('options');
                    }}
                  />
                  <input
                    className={styles.rowInput}
                    dir="ltr"
                    placeholder={t('menuItems.optionNameEnPlaceholder')}
                    aria-label={`${t('menuItems.optionNameEnPlaceholder')} ${index + 1}`}
                    value={opt.nameEn}
                    maxLength={MENU_ITEM_LIMITS.maxOptionNameLength}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        options: prev.options.map((row) =>
                          row.key === opt.key ? { ...row, nameEn: val } : row,
                        ),
                      }));
                      clearError('options');
                    }}
                  />
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    className={styles.rowInput}
                    dir="ltr"
                    placeholder={t('menuItems.optionPricePlaceholder')}
                    aria-label={`${t('menuItems.optionPricePlaceholder')} ${index + 1}`}
                    value={opt.price}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        options: prev.options.map((row) =>
                          row.key === opt.key ? { ...row, price: val } : row,
                        ),
                      }));
                      clearError('options');
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />}
                    aria-label={t('menuItems.removeRow')}
                    disabled={submitting}
                    onClick={() => handleRemoveOption(opt.key)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Explicit Add-ons */}
        <section className={styles.section}>
          <div className={styles.sectionHeaderRow}>
            <div>
              <h3 className={styles.sectionTitle}>{t('menuItems.sectionAddons')}</h3>
              <p className={styles.sectionSub}>{t('menuItems.addonsHint')}</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<Plus size={13} strokeWidth={2} aria-hidden="true" />}
              disabled={submitting || values.addons.length >= MENU_ITEM_LIMITS.maxAddons}
              onClick={handleAddAddon}
            >
              {t('menuItems.addAddon')}
            </Button>
          </div>

          {errors.addons && (
            <p className={formStyles.error} role="alert">
              {errorText(errors.addons)}
            </p>
          )}

          {values.addons.length > 0 && (
            <div className={styles.rowsList}>
              {values.addons.map((addon, index) => (
                <div key={addon.key} className={styles.addonRow}>
                  <input
                    className={styles.rowInput}
                    dir="rtl"
                    placeholder={t('menuItems.addonNameArPlaceholder')}
                    aria-label={`${t('menuItems.addonNameArPlaceholder')} ${index + 1}`}
                    value={addon.nameAr}
                    maxLength={MENU_ITEM_LIMITS.maxOptionNameLength}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        addons: prev.addons.map((row) =>
                          row.key === addon.key ? { ...row, nameAr: val } : row,
                        ),
                      }));
                      clearError('addons');
                    }}
                  />
                  <input
                    className={styles.rowInput}
                    dir="ltr"
                    placeholder={t('menuItems.addonNameEnPlaceholder')}
                    aria-label={`${t('menuItems.addonNameEnPlaceholder')} ${index + 1}`}
                    value={addon.nameEn}
                    maxLength={MENU_ITEM_LIMITS.maxOptionNameLength}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        addons: prev.addons.map((row) =>
                          row.key === addon.key ? { ...row, nameEn: val } : row,
                        ),
                      }));
                      clearError('addons');
                    }}
                  />
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    className={styles.rowInput}
                    dir="ltr"
                    placeholder={t('menuItems.addonPricePlaceholder')}
                    aria-label={`${t('menuItems.addonPricePlaceholder')} ${index + 1}`}
                    value={addon.price}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        addons: prev.addons.map((row) =>
                          row.key === addon.key ? { ...row, price: val } : row,
                        ),
                      }));
                      clearError('addons');
                    }}
                  />
                  <input
                    type="url"
                    className={styles.rowInput}
                    dir="ltr"
                    placeholder={t('menuItems.addonImagePlaceholder')}
                    aria-label={`${t('menuItems.addonImagePlaceholder')} ${index + 1}`}
                    value={addon.imageUrl}
                    maxLength={MENU_ITEM_LIMITS.maxImageUrlLength}
                    disabled={submitting}
                    onChange={(e) => {
                      const val = e.target.value;
                      setValues((prev) => ({
                        ...prev,
                        addons: prev.addons.map((row) =>
                          row.key === addon.key ? { ...row, imageUrl: val } : row,
                        ),
                      }));
                      clearError('addons');
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />}
                    aria-label={t('menuItems.removeRow')}
                    disabled={submitting}
                    onClick={() => handleRemoveAddon(addon.key)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Active toggle */}
        <section className={styles.section}>
          <div className={styles.switchHeader}>
            <div>
              <h3 className={styles.sectionTitle}>{t('menuItems.fieldIsActive')}</h3>
              <p className={styles.sectionSub}>{t('menuItems.activeHint')}</p>
            </div>
            <Switch
              checked={values.isActive}
              disabled={submitting || !mutationEnabled}
              onChange={(checked) => setValues((prev) => ({ ...prev, isActive: checked }))}
              label={t('menuItems.fieldIsActive')}
            />
          </div>
        </section>
      </form>
    </Dialog>
  );
}
