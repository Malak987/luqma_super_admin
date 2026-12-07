/** One advertisement of the Owner's restaurant. */
export interface AdvertisementData {
  id: string;
  storeId: string;
  imageUrl: string | null;
  description: string | null;
  menuItemId: string | null;
  menuItemNameAr: string | null;
  menuItemNameEn: string | null;
  durationHours: number;
  isActive: boolean;
  /**
   * Super Admin approval gate: a new ad starts unapproved and only reaches
   * customers after `PUT /api/Advertisement/Approve/{id}` (admin-only).
   * The Owner can never approve their own ad.
   */
  isApproved: boolean;
  createdAt: string | null;
}

export type AdvertisementApprovalState = 'pending' | 'approved';

export function advertisementApprovalState(ad: Pick<AdvertisementData, 'isApproved'>): AdvertisementApprovalState {
  return ad.isApproved ? 'approved' : 'pending';
}

/** Display status of an ad in the Owner's management list. */
export type AdvertisementDisplayStatus = 'pending' | 'live' | 'off' | 'expired';

export function advertisementDisplayStatus(
  ad: Pick<AdvertisementData, 'isApproved' | 'isActive' | 'createdAt' | 'durationHours'>,
  now = Date.now(),
): AdvertisementDisplayStatus {
  if (!ad.isApproved) return 'pending';
  if (isAdvertisementExpired(ad, now)) return 'expired';
  return ad.isActive ? 'live' : 'off';
}

export interface DurationPreset {
  hours: number;
  labelKey:
    | 'ads.duration1h'
    | 'ads.duration2h'
    | 'ads.duration6h'
    | 'ads.durationDay'
    | 'ads.durationWeek';
}

export const DURATION_PRESETS: readonly DurationPreset[] = [
  { hours: 1, labelKey: 'ads.duration1h' },
  { hours: 2, labelKey: 'ads.duration2h' },
  { hours: 6, labelKey: 'ads.duration6h' },
  { hours: 24, labelKey: 'ads.durationDay' },
  { hours: 168, labelKey: 'ads.durationWeek' },
] as const;

/** When the ad stops: creation time + its duration (backend-enforced display expiry). */
export function advertisementEndsAt(ad: Pick<AdvertisementData, 'createdAt' | 'durationHours'>): number | null {
  if (!ad.createdAt || !(ad.durationHours > 0)) return null;
  const created = Date.parse(ad.createdAt);
  if (!Number.isFinite(created)) return null;
  return created + ad.durationHours * 3_600_000;
}

export function advertisementRemainingMs(
  ad: Pick<AdvertisementData, 'createdAt' | 'durationHours'>,
  now = Date.now(),
): number | null {
  const endsAt = advertisementEndsAt(ad);
  return endsAt === null ? null : Math.max(0, endsAt - now);
}

export function isAdvertisementExpired(
  ad: Pick<AdvertisementData, 'createdAt' | 'durationHours'>,
  now = Date.now(),
): boolean {
  const remaining = advertisementRemainingMs(ad, now);
  return remaining !== null && remaining <= 0;
}

/**
 * Local schedule for the promo item behind an ad published from this
 * dashboard. The item is created INACTIVE and is only switched on by the
 * watcher once the Super Admin approves the ad (`itemActivated`), and is
 * switched off again via `PUT /api/MenuItem/SetActive/{id}` when `endsAt`
 * passes or the ad stops being approved/live — so the offer is never
 * visible before approval and disappears everywhere on expiry.
 */
export interface PromoSchedule {
  storeId: string;
  advertisementId: string;
  menuItemId: string;
  endsAt: number;
  itemActivated: boolean;
}

/**
 * Whether the watcher should switch the promo item on right now: the ad
 * is admin-approved, switched on, unexpired, and the item is not on yet.
 */
export function shouldActivatePromoItem(
  schedule: Pick<PromoSchedule, 'itemActivated' | 'endsAt'>,
  ad: Pick<AdvertisementData, 'isApproved' | 'isActive' | 'createdAt' | 'durationHours'>,
  now = Date.now(),
): boolean {
  return (
    !schedule.itemActivated &&
    now < schedule.endsAt &&
    ad.isApproved &&
    ad.isActive &&
    !isAdvertisementExpired(ad, now)
  );
}

/** Item is on but the ad no longer is approved/live → switch the item off. */
export function shouldDeactivatePromoItem(
  schedule: Pick<PromoSchedule, 'itemActivated'>,
  ad: Pick<AdvertisementData, 'isApproved' | 'isActive'>,
): boolean {
  return schedule.itemActivated && (!ad.isApproved || !ad.isActive);
}

const SCHEDULE_KEY = 'luqma.promoSchedules.v1';

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadPromoSchedules(storage: Pick<Storage, 'getItem'> | null = safeStorage()): PromoSchedule[] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SCHEDULE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is PromoSchedule =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as PromoSchedule).storeId === 'string' &&
          typeof (item as PromoSchedule).menuItemId === 'string' &&
          typeof (item as PromoSchedule).endsAt === 'number',
      )
      .map((item) => ({ ...item, itemActivated: item.itemActivated === true }));
  } catch {
    return [];
  }
}

export function savePromoSchedules(
  schedules: readonly PromoSchedule[],
  storage: Pick<Storage, 'setItem'> | null = safeStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(SCHEDULE_KEY, JSON.stringify(schedules.slice(-50)));
  } catch {
    // Non-fatal: expiry automation resumes next visit.
  }
}

export function upsertPromoSchedule(
  schedules: readonly PromoSchedule[],
  schedule: PromoSchedule,
): PromoSchedule[] {
  return [
    ...schedules.filter(
      (item) => !(item.storeId === schedule.storeId && item.advertisementId === schedule.advertisementId),
    ),
    schedule,
  ];
}

export function removePromoSchedule(
  schedules: readonly PromoSchedule[],
  storeId: string,
  advertisementId: string,
): PromoSchedule[] {
  return schedules.filter(
    (item) => !(item.storeId === storeId && item.advertisementId === advertisementId),
  );
}

export function expiredPromoSchedules(
  schedules: readonly PromoSchedule[],
  storeId: string,
  now = Date.now(),
): PromoSchedule[] {
  return schedules.filter((item) => item.storeId === storeId && item.endsAt <= now);
}
