import { useI18n } from '../../../i18n/context';
import { cx } from '../../../lib/cx';
import {
  formatMotorcyclePlateValue,
  getPlateDisplayTokens,
} from '../domain/motorcyclePlate';
import styles from './EgyptianMotoPlate.module.css';

interface EgyptianMotoPlateProps {
  letters: string;
  numbers: string;
  isActive?: boolean;
  size?: 'sm' | 'md' | 'lg';
  decorative?: boolean;
  className?: string;
}

/**
 * Authentic Egyptian motorcycle license plate container:
 * - Top metallic blue band with bolt holes and embossed "EGYPT | مصر"
 * - Reflective white lower plate with right-edge security strip
 * - Stacked rows: isolated spaced letters on top, spaced digits on bottom
 */
export function EgyptianMotoPlate({
  letters,
  numbers,
  isActive = true,
  size = 'md',
  decorative = false,
  className,
}: EgyptianMotoPlateProps) {
  const { t, locale } = useI18n();
  const { letterChars, numberChars, isArabicLetters } = getPlateDisplayTokens(
    { letters, numbers },
    locale,
  );

  const combinedText = formatMotorcyclePlateValue({ letters, numbers });
  const ariaLabel = t('deliveryDrivers.plateAria', {
    plate: combinedText || t('deliveryDrivers.platePlaceholder'),
  });

  const placeholderDigits = locale === 'ar' ? ['٠', '٠', '٠', '٠'] : ['0', '0', '0', '0'];
  const compactLetters = letterChars.length > 3;
  const compactNumbers = numberChars.length > 4;

  return (
    <div
      className={cx(
        styles.plate,
        styles[`size_${size}`],
        isActive ? styles.active : styles.inactive,
        className,
      )}
      data-egypt-plate="true"
      data-plate-active={isActive ? 'true' : 'false'}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : ariaLabel}
      aria-hidden={decorative ? true : undefined}
    >
      <div className={styles.header} dir="ltr">
        {size !== 'sm' && (
          <div className={styles.bolts} aria-hidden="true">
            <span className={styles.bolt} />
            <span className={styles.bolt} />
          </div>
        )}
        <div className={styles.headerText}>
          <span className={styles.headerEn}>EGYPT</span>
          <span className={styles.headerAr}>مصر</span>
        </div>
      </div>

      <div className={styles.body}>
        <span className={styles.securityStrip} aria-hidden="true" />

        <div
          className={cx(
            styles.lettersRow,
            compactLetters && styles.rowCompact,
            letterChars.length === 0 && styles.rowEmpty,
          )}
          dir={isArabicLetters ? 'rtl' : 'ltr'}
        >
          {letterChars.length > 0 ? (
            letterChars.map((char, index) => (
              <span className={styles.glyph} key={`l-${index}-${char}`}>
                {char}
              </span>
            ))
          ) : (
            <span className={styles.placeholderGlyph}>— — —</span>
          )}
        </div>

        <div
          className={cx(
            styles.numbersRow,
            compactNumbers && styles.rowCompact,
            numberChars.length === 0 && styles.rowEmpty,
          )}
          dir="ltr"
        >
          {numberChars.length > 0
            ? numberChars.map((digit, index) => (
                <span className={styles.glyph} key={`n-${index}-${digit}`}>
                  {digit}
                </span>
              ))
            : placeholderDigits.map((digit, index) => (
                <span className={styles.placeholderGlyph} key={`pn-${index}`}>
                  {digit}
                </span>
              ))}
        </div>
      </div>
    </div>
  );
}
