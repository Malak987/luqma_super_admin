import type { Locale } from '../../../i18n/locale';
import { DELIVERY_DRIVER_LIMITS } from './deliveryDriverForm';

export const PLATE_LIMITS = {
  maxLettersLength: 15,
  maxNumbersLength: 12,
} as const;

export interface MotorcyclePlateParts {
  letters: string;
  numbers: string;
}

export type MotorcyclePlateErrorCode =
  | 'plateLettersRequired'
  | 'plateLettersInvalid'
  | 'plateNumbersRequired'
  | 'plateNumbersInvalid'
  | 'motorcycleMaxLength';

export interface MotorcyclePlateErrors {
  plateLetters?: MotorcyclePlateErrorCode;
  plateNumbers?: MotorcyclePlateErrorCode;
}

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const LETTERS_ONLY_RE = /^[\p{L}\s-]+$/u;
const DIGITS_ONLY_RE = /^[0-9\u0660-\u0669\u06F0-\u06F9\s-]+$/;
const LETTER_CHAR_RE = /\p{L}/gu;
const DIGIT_CHAR_RE = /[0-9\u0660-\u0669\u06F0-\u06F9]/g;

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

export function hasArabicScript(value: string): boolean {
  return ARABIC_SCRIPT_RE.test(value);
}

export function toArabicIndicDigits(value: string): string {
  return value.replace(/[0-9\u06F0-\u06F9]/g, (char) => {
    const code = char.charCodeAt(0);
    if (code >= 48 && code <= 57) {
      return ARABIC_INDIC_DIGITS[code - 48];
    }
    if (code >= 0x06f0 && code <= 0x06f9) {
      return ARABIC_INDIC_DIGITS[code - 0x06f0];
    }
    return char;
  });
}

function normalizeLettersValue(raw: string): string {
  const chars = raw.match(LETTER_CHAR_RE) ?? [];
  if (chars.length === 0) {
    return '';
  }
  const joined = chars.join('');
  if (hasArabicScript(joined)) {
    return chars.join(' ');
  }
  return joined.toUpperCase();
}

function normalizeNumbersValue(raw: string): string {
  const digits = raw.match(DIGIT_CHAR_RE) ?? [];
  return digits.join('');
}

/**
 * Splits a stored backend `motorcycleNumber` string (e.g. "ص س ف 3543",
 * "صسف ٣٥٤٣", "ABC-1234", or "1234 ص س ف") into separate letters and numbers
 * fields for the Egyptian motorcycle plate UI and two-field form.
 */
export function parseMotorcyclePlate(raw: string): MotorcyclePlateParts {
  if (!raw || !raw.trim()) {
    return { letters: '', numbers: '' };
  }

  return {
    letters: normalizeLettersValue(raw),
    numbers: normalizeNumbersValue(raw),
  };
}

/**
 * Combines separate letters and numbers fields into the single backend
 * `motorcycleNumber` string expected by `SaveDeliveryDriverRequest` and
 * `UpdateDeliveryDriverRequest`.
 */
export function formatMotorcyclePlateValue(parts: MotorcyclePlateParts): string {
  const letters = normalizeLettersValue(parts.letters);
  const numbers = normalizeNumbersValue(parts.numbers);

  if (letters && numbers) {
    return `${letters} ${numbers}`;
  }
  return letters || numbers;
}

export interface PlateDisplayTokens {
  letterChars: string[];
  numberChars: string[];
  isArabicLetters: boolean;
}

/**
 * Produces individual isolated characters for the authentic two-row Egyptian
 * motorcycle plate visual (top row: spaced letters, bottom row: spaced digits).
 */
export function getPlateDisplayTokens(
  parts: MotorcyclePlateParts,
  locale: Locale,
): PlateDisplayTokens {
  const rawLetters = parts.letters.match(LETTER_CHAR_RE) ?? [];
  const rawDigits = parts.numbers.match(DIGIT_CHAR_RE) ?? [];

  const isArabicLetters =
    rawLetters.length > 0 ? hasArabicScript(rawLetters.join('')) : locale === 'ar';

  const letterChars = isArabicLetters
    ? rawLetters
    : rawLetters.map((char) => char.toUpperCase());

  const useArabicDigits = isArabicLetters || locale === 'ar';
  const numberChars = useArabicDigits
    ? rawDigits.map((digit) => toArabicIndicDigits(digit))
    : rawDigits;

  return {
    letterChars,
    numberChars,
    isArabicLetters,
  };
}

export function validateMotorcyclePlateParts(
  parts: MotorcyclePlateParts,
): MotorcyclePlateErrors {
  const errors: MotorcyclePlateErrors = {};

  const trimmedLetters = parts.letters.trim();
  const trimmedNumbers = parts.numbers.trim();

  if (!trimmedLetters) {
    errors.plateLetters = 'plateLettersRequired';
  } else if (
    !LETTERS_ONLY_RE.test(trimmedLetters) ||
    (trimmedLetters.match(LETTER_CHAR_RE) ?? []).length === 0
  ) {
    errors.plateLetters = 'plateLettersInvalid';
  }

  if (!trimmedNumbers) {
    errors.plateNumbers = 'plateNumbersRequired';
  } else if (
    !DIGITS_ONLY_RE.test(trimmedNumbers) ||
    (trimmedNumbers.match(DIGIT_CHAR_RE) ?? []).length === 0
  ) {
    errors.plateNumbers = 'plateNumbersInvalid';
  }

  const combined = formatMotorcyclePlateValue(parts);
  if (combined.length > DELIVERY_DRIVER_LIMITS.maxMotorcycleLength) {
    if (!errors.plateLetters) {
      errors.plateLetters = 'motorcycleMaxLength';
    }
    if (!errors.plateNumbers) {
      errors.plateNumbers = 'motorcycleMaxLength';
    }
  }

  return errors;
}
