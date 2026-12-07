import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Phone } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Dialog } from '../../../components/ui/Dialog';
import { Input } from '../../../components/ui/Field';
import { Badge } from '../../../components/ui/Primitives';
import { useI18n } from '../../../i18n/context';
import type { TranslationKey } from '../../../i18n/en';
import { ApiError } from '../../../lib/api/errors';
import { cx } from '../../../lib/cx';
import type { DeliveryDriverData, DeliveryDriverInput } from '../api/deliveryDriver.types';
import {
  DELIVERY_DRIVER_LIMITS,
  validateDeliveryDriverForm,
  type DeliveryDriverFormErrorCode,
} from '../domain/deliveryDriverForm';
import {
  PLATE_LIMITS,
  formatMotorcyclePlateValue,
  parseMotorcyclePlate,
  validateMotorcyclePlateParts,
  type MotorcyclePlateErrorCode,
} from '../domain/motorcyclePlate';
import { DeliveryDriverVisual } from './DeliveryDriverVisual';
import { EgyptianMotoPlate } from './EgyptianMotoPlate';
import styles from './DeliveryDriverFormDialog.module.css';

interface DeliveryDriverFormDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  driver: DeliveryDriverData | null;
  onClose: () => void;
  onSubmit: (input: DeliveryDriverInput) => Promise<void>;
}

type CombinedFormErrorCode = DeliveryDriverFormErrorCode | MotorcyclePlateErrorCode;

interface DialogFormErrors {
  name?: DeliveryDriverFormErrorCode;
  phoneNumber?: DeliveryDriverFormErrorCode;
  plateLetters?: MotorcyclePlateErrorCode;
  plateNumbers?: MotorcyclePlateErrorCode;
}

const errorKeys: Record<CombinedFormErrorCode, TranslationKey> = {
  nameRequired: 'deliveryDrivers.errNameRequired',
  nameMaxLength: 'deliveryDrivers.errNameMaxLength',
  phoneRequired: 'deliveryDrivers.errPhoneRequired',
  phoneInvalid: 'deliveryDrivers.errPhoneInvalid',
  motorcycleRequired: 'deliveryDrivers.errMotorcycleRequired',
  motorcycleMaxLength: 'deliveryDrivers.errMotorcycleMaxLength',
  plateLettersRequired: 'deliveryDrivers.errPlateLettersRequired',
  plateLettersInvalid: 'deliveryDrivers.errPlateLettersInvalid',
  plateNumbersRequired: 'deliveryDrivers.errPlateNumbersRequired',
  plateNumbersInvalid: 'deliveryDrivers.errPlateNumbersInvalid',
};

export function DeliveryDriverFormDialog({
  open,
  mode,
  driver,
  onClose,
  onSubmit,
}: DeliveryDriverFormDialogProps) {
  const { t } = useI18n();
  const initialPlate =
    mode === 'edit' && driver
      ? parseMotorcyclePlate(driver.motorcycleNumber)
      : { letters: '', numbers: '' };

  const [name, setName] = useState(() => (mode === 'edit' && driver ? driver.name : ''));
  const [phoneNumber, setPhoneNumber] = useState(() =>
    mode === 'edit' && driver ? driver.phoneNumber : '',
  );
  const [plateLetters, setPlateLetters] = useState(() => initialPlate.letters);
  const [plateNumbers, setPlateNumbers] = useState(() => initialPlate.numbers);
  const [errors, setErrors] = useState<DialogFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    submittingRef.current = false;
    if (!open) {
      return;
    }

    if (mode === 'edit' && driver) {
      const parsed = parseMotorcyclePlate(driver.motorcycleNumber);
      setName(driver.name);
      setPhoneNumber(driver.phoneNumber);
      setPlateLetters(parsed.letters);
      setPlateNumbers(parsed.numbers);
    } else {
      setName('');
      setPhoneNumber('');
      setPlateLetters('');
      setPlateNumbers('');
    }

    setErrors({});
    setSubmitError(null);
    setSaving(false);
  }, [driver, mode, open]);

  const previewIsActive = mode === 'edit' && driver ? driver.isActive : true;
  const previewName = name.trim() || t('deliveryDrivers.previewUnnamed');
  const previewPhone = phoneNumber.trim() || t('deliveryDrivers.notProvided');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || saving) {
      return;
    }

    const plateErrors = validateMotorcyclePlateParts({
      letters: plateLetters,
      numbers: plateNumbers,
    });
    const combinedMotorcycleNumber = formatMotorcyclePlateValue({
      letters: plateLetters,
      numbers: plateNumbers,
    });
    const baseErrors = validateDeliveryDriverForm({
      name,
      phoneNumber,
      motorcycleNumber: combinedMotorcycleNumber,
    });

    const nextErrors: DialogFormErrors = {
      name: baseErrors.name,
      phoneNumber: baseErrors.phoneNumber,
      plateLetters: plateErrors.plateLetters,
      plateNumbers: plateErrors.plateNumbers,
    };

    if (
      nextErrors.name ||
      nextErrors.phoneNumber ||
      nextErrors.plateLetters ||
      nextErrors.plateNumbers
    ) {
      setErrors(nextErrors);
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setSubmitError(null);

    try {
      await onSubmit({
        name: name.trim(),
        phoneNumber: phoneNumber.trim(),
        motorcycleNumber: combinedMotorcycleNumber,
      });
    } catch (caught) {
      const forbidden =
        caught instanceof ApiError &&
        (caught.kind === 'forbidden' || caught.kind === 'ownership-unverified');
      setSubmitError(
        forbidden ? t('deliveryDrivers.forbiddenError') : t('deliveryDrivers.saveError'),
      );
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const title =
    mode === 'create' ? t('deliveryDrivers.createTitle') : t('deliveryDrivers.editTitle');
  const subtitle =
    mode === 'create' ? t('deliveryDrivers.createSubtitle') : t('deliveryDrivers.editSubtitle');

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
          <Button type="submit" form="delivery-driver-form" size="sm" loading={saving}>
            {saving
              ? t('deliveryDrivers.saving')
              : mode === 'create'
                ? t('deliveryDrivers.createSubmit')
                : t('deliveryDrivers.updateSubmit')}
          </Button>
        </>
      }
    >
      <form id="delivery-driver-form" className={styles.form} onSubmit={handleSubmit} noValidate>
        {submitError && (
          <div className={styles.errorBanner} role="alert">
            {submitError}
          </div>
        )}

        <section
          className={cx(
            styles.previewCard,
            !previewIsActive && styles.previewCardInactive,
          )}
          aria-label={t('deliveryDrivers.previewTitle')}
        >
          <div className={styles.previewHeader}>
            <span className={styles.previewTitle}>{t('deliveryDrivers.previewTitle')}</span>
            <Badge tone={previewIsActive ? 'success' : 'neutral'} dot>
              {previewIsActive
                ? t('deliveryDrivers.statusActive')
                : t('deliveryDrivers.statusInactive')}
            </Badge>
          </div>

          <div className={styles.previewStage}>
            <div className={styles.previewScooter}>
              <DeliveryDriverVisual isActive={previewIsActive} size="md" />
            </div>
            <EgyptianMotoPlate
              letters={plateLetters}
              numbers={plateNumbers}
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
            <span
              className={cx(
                styles.previewPhone,
                !phoneNumber.trim() && styles.previewPhonePlaceholder,
              )}
              dir="ltr"
            >
              <Phone size={12} strokeWidth={1.9} aria-hidden="true" />
              {previewPhone}
            </span>
          </div>
        </section>

        <Input
          label={t('deliveryDrivers.fieldName')}
          placeholder={t('deliveryDrivers.fieldNamePlaceholder')}
          value={name}
          maxLength={DELIVERY_DRIVER_LIMITS.maxNameLength}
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

        <Input
          label={t('deliveryDrivers.fieldPhone')}
          placeholder={t('deliveryDrivers.fieldPhonePlaceholder')}
          type="tel"
          value={phoneNumber}
          maxLength={DELIVERY_DRIVER_LIMITS.maxPhoneLength}
          startIcon={<Phone size={15} strokeWidth={1.7} aria-hidden="true" />}
          onChange={(event) => {
            setPhoneNumber(event.target.value);
            setSubmitError(null);
            if (errors.phoneNumber) {
              setErrors((current) => ({ ...current, phoneNumber: undefined }));
            }
          }}
          error={errors.phoneNumber ? t(errorKeys[errors.phoneNumber]) : undefined}
          dir="ltr"
          required
        />

        <div className={styles.plateFieldset}>
          <div className={styles.plateInputsGrid}>
            <Input
              label={t('deliveryDrivers.fieldPlateLetters')}
              placeholder={t('deliveryDrivers.fieldPlateLettersPlaceholder')}
              value={plateLetters}
              maxLength={PLATE_LIMITS.maxLettersLength}
              onChange={(event) => {
                setPlateLetters(event.target.value);
                setSubmitError(null);
                if (errors.plateLetters) {
                  setErrors((current) => ({ ...current, plateLetters: undefined }));
                }
              }}
              error={errors.plateLetters ? t(errorKeys[errors.plateLetters]) : undefined}
              dir="auto"
              required
            />

            <Input
              label={t('deliveryDrivers.fieldPlateNumbers')}
              placeholder={t('deliveryDrivers.fieldPlateNumbersPlaceholder')}
              value={plateNumbers}
              maxLength={PLATE_LIMITS.maxNumbersLength}
              inputMode="numeric"
              onChange={(event) => {
                setPlateNumbers(event.target.value);
                setSubmitError(null);
                if (errors.plateNumbers) {
                  setErrors((current) => ({ ...current, plateNumbers: undefined }));
                }
              }}
              error={errors.plateNumbers ? t(errorKeys[errors.plateNumbers]) : undefined}
              dir="ltr"
              required
            />
          </div>
          <p className={styles.plateHint}>{t('deliveryDrivers.plateHint')}</p>
        </div>
      </form>
    </Dialog>
  );
}
