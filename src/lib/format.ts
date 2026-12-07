import { localeTag, type Locale } from '../i18n/locale';

type NumberOptions = Intl.NumberFormatOptions;

function makeNumberFormat(locale: Locale, options: NumberOptions): Intl.NumberFormat {
  return new Intl.NumberFormat(localeTag(locale), options);
}

export function formatNumber(
  value: number,
  locale: Locale,
  options: NumberOptions = {},
): string {
  return makeNumberFormat(locale, {
    maximumFractionDigits: 1,
    ...options,
  }).format(value);
}

export function formatCompactNumber(value: number, locale: Locale): string {
  return makeNumberFormat(locale, {
    notation: 'compact',
    compactDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatCurrency(
  value: number,
  locale: Locale,
  options: NumberOptions = {},
): string {
  return makeNumberFormat(locale, {
    style: 'currency',
    currency: 'EGP',
    currencyDisplay: locale === 'ar' ? 'symbol' : 'code',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
    ...options,
  }).format(value);
}

export function formatPercent(
  value: number,
  locale: Locale,
  options: NumberOptions = {},
): string {
  return makeNumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
    ...options,
  }).format(value / 100);
}

export function formatRating(value: number, locale: Locale): string {
  return formatNumber(value, locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/**
 * Accepts both the date-only strings used by charts (``2026-12-27``) and the
 * full ISO timestamps the API returns (``2026-12-27T19:11:41.230Z``).
 * Appending the day suffix to a full timestamp produced an Invalid Date and
 * crashed the commissions/orders/users screens with a RangeError, so the
 * input shape is respected here and unparseable values degrade to "—".
 */
function toDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = trimmed.includes('T')
    ? new Date(trimmed)
    : new Date(`${trimmed}T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatDate(
  iso: string,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  const date = toDate(iso);
  if (!date) return '—';
  return new Intl.DateTimeFormat(localeTag(locale), options).format(date);
}

export function formatShortDate(iso: string, locale: Locale): string {
  return formatDate(iso, locale, { day: 'numeric', month: 'short' });
}

export function formatChartDay(iso: string, locale: Locale): string {
  const date = toDate(iso);
  if (!date) return '—';
  return new Intl.DateTimeFormat(localeTag(locale), {
    weekday: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatHour(hour: number, locale: Locale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    hour: 'numeric',
  }).format(new Date(2026, 10, 23, hour));
}

export function formatRelativeMinutes(minutes: number, locale: Locale): string {
  const formatter = new Intl.RelativeTimeFormat(localeTag(locale), { numeric: 'auto' });

  if (minutes < 60) {
    return formatter.format(-minutes, 'minute');
  }

  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return formatter.format(-hours, 'hour');
  }

  const days = Math.round(hours / 24);
  return formatter.format(-days, 'day');
}

export function localized(
  value: { en: string; ar: string },
  locale: Locale,
): string {
  return value[locale];
}
