import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Users } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input } from '../../../components/ui/Field';
import { Badge } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import type { TranslationKey } from '../../../i18n/en';
import { ApiError } from '../../../lib/api/errors';
import { cx } from '../../../lib/cx';
import { formatNumber } from '../../../lib/format';
import type { TableData, TableInput } from '../api/table.types';
import {
  TABLE_LIMITS,
  validateTableForm,
  type TableFormErrorCode,
  type TableFormErrors,
} from '../domain/tableForm';
import { TABLE_TIER_LABEL_KEY, getTableSeatingTier } from '../domain/tableSeating';
import { TableVisual } from './TableVisual';
import styles from './TableFormDialog.module.css';

interface TableFormDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  table: TableData | null;
  onClose: () => void;
  onSubmit: (input: TableInput) => Promise<void>;
}

const errorKeys: Record<TableFormErrorCode, TranslationKey> = {
  nameRequired: 'tables.errNameRequired',
  nameMaxLength: 'tables.errNameMaxLength',
  capacityInvalid: 'tables.errCapacityInvalid',
};

const QUICK_CAPACITY_PRESETS = [2, 4, 6, 8] as const;

function parseLiveCapacity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const value = Number(trimmed);
  if (
    !Number.isInteger(value) ||
    value < TABLE_LIMITS.minCapacity ||
    value > TABLE_LIMITS.maxCapacity
  ) {
    return null;
  }
  return value;
}

export function TableFormDialog({
  open,
  mode,
  table,
  onClose,
  onSubmit,
}: TableFormDialogProps) {
  const { t, locale } = useI18n();
  const [name, setName] = useState(() => (mode === 'edit' && table ? table.name : ''));
  const [capacity, setCapacity] = useState(() =>
    mode === 'edit' && table ? String(table.capacity) : '4',
  );
  const [errors, setErrors] = useState<TableFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    submittingRef.current = false;
    if (!open) {
      return;
    }

    if (mode === 'edit' && table) {
      setName(table.name);
      setCapacity(String(table.capacity));
    } else {
      setName('');
      setCapacity('4');
    }

    setErrors({});
    setSubmitError(null);
    setSaving(false);
  }, [mode, open, table]);

  const parsedCapacity = useMemo(() => parseLiveCapacity(capacity), [capacity]);
  const fallbackCapacity = mode === 'edit' && table ? table.capacity : 4;
  const previewCapacity = parsedCapacity ?? fallbackCapacity;
  const previewTier = getTableSeatingTier(previewCapacity);
  const previewIsActive = mode === 'edit' && table ? table.isActive : true;
  const previewName = name.trim() || t('tables.previewUnnamed');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || saving) {
      return;
    }

    const nextErrors = validateTableForm({ name, capacity });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setSubmitError(null);

    try {
      await onSubmit({
        name: name.trim(),
        capacity: Number(capacity.trim()),
      });
    } catch (caught) {
      const forbidden =
        caught instanceof ApiError &&
        (caught.kind === 'forbidden' || caught.kind === 'ownership-unverified');
      setSubmitError(forbidden ? t('tables.forbiddenError') : t('tables.saveError'));
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const title = mode === 'create' ? t('tables.createTitle') : t('tables.editTitle');
  const subtitle = mode === 'create' ? t('tables.createSubtitle') : t('tables.editSubtitle');

  return (
    <Dialog
      open={open}
      onClose={saving ? () => undefined : onClose}
      title={title}
      description={subtitle}
      size="sm"
      closeLabel={t('dialog.close')}
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="table-form" size="sm" loading={saving}>
            {saving
              ? t('tables.saving')
              : mode === 'create'
                ? t('tables.createSubmit')
                : t('tables.updateSubmit')}
          </Button>
        </>
      }
    >
      <form id="table-form" className={styles.form} onSubmit={handleSubmit} noValidate>
        {submitError && (
          <div className={styles.errorBanner} role="alert">
            {submitError}
          </div>
        )}

        <section
          className={cx(
            styles.previewCard,
            !previewIsActive && styles.previewCardInactive,
            parsedCapacity === null && styles.previewCardDimmed,
          )}
          aria-label={t('tables.previewTitle')}
        >
          <div className={styles.previewHeader}>
            <span className={styles.previewTitle}>{t('tables.previewTitle')}</span>
            <Badge tone={previewIsActive ? 'accent' : 'neutral'}>
              {t(TABLE_TIER_LABEL_KEY[previewTier])}
            </Badge>
          </div>

          <div className={styles.previewStage}>
            <TableVisual
              capacity={previewCapacity}
              isActive={previewIsActive}
              size="lg"
            />
          </div>

          <div className={styles.previewFooter}>
            <span
              className={cx(
                styles.previewName,
                !name.trim() && styles.previewNamePlaceholder,
              )}
              dir="auto"
            >
              {previewName}
            </span>

            {parsedCapacity !== null ? (
              <span className={styles.previewSeats}>
                <Users size={13} strokeWidth={1.9} aria-hidden="true" />
                {t('tables.seatsCount', {
                  count: formatNumber(parsedCapacity, locale),
                })}
              </span>
            ) : (
              <span className={styles.previewHint}>{t('tables.previewInvalidCapacity')}</span>
            )}
          </div>
        </section>

        <Input
          label={t('tables.fieldName')}
          placeholder={t('tables.fieldNamePlaceholder')}
          value={name}
          maxLength={TABLE_LIMITS.maxNameLength}
          onChange={(event) => {
            setName(event.target.value);
            setSubmitError(null);
            if (errors.name) {
              setErrors((current) => ({ ...current, name: undefined }));
            }
          }}
          error={errors.name ? t(errorKeys[errors.name]) : undefined}
          dir="auto"
          required
        />

        <div className={styles.capacityBlock}>
          <Input
            label={t('tables.fieldCapacity')}
            hint={t('tables.fieldCapacityHint')}
            type="number"
            min={TABLE_LIMITS.minCapacity}
            max={TABLE_LIMITS.maxCapacity}
            step={1}
            inputMode="numeric"
            value={capacity}
            onChange={(event) => {
              setCapacity(event.target.value);
              setSubmitError(null);
              if (errors.capacity) {
                setErrors((current) => ({ ...current, capacity: undefined }));
              }
            }}
            error={errors.capacity ? t(errorKeys[errors.capacity]) : undefined}
            dir="ltr"
            required
          />

          <div
            className={styles.presetRow}
            role="group"
            aria-label={t('tables.quickCapacityAria')}
          >
            {QUICK_CAPACITY_PRESETS.map((preset) => {
              const selected = parsedCapacity === preset;
              const tier = getTableSeatingTier(preset);
              return (
                <button
                  key={preset}
                  type="button"
                  className={cx(styles.presetChip, selected && styles.presetChipActive)}
                  aria-pressed={selected}
                  onClick={() => {
                    setCapacity(String(preset));
                    setSubmitError(null);
                    if (errors.capacity) {
                      setErrors((current) => ({ ...current, capacity: undefined }));
                    }
                  }}
                >
                  <span className={styles.presetNumber}>{formatNumber(preset, locale)}</span>
                  <span className={styles.presetLabel}>{t(TABLE_TIER_LABEL_KEY[tier])}</span>
                </button>
              );
            })}
          </div>
        </div>
      </form>
    </Dialog>
  );
}
