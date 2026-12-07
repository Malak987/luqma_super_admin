import { useEffect } from 'react';
import { useToast } from '../../../components/feedback/ToastContext';
import { useI18n } from '../../../i18n/context';
import { useStore } from '../../store/session/context';
import {
  getStoreAdvertisements,
  setPromoItemActive,
  updateAdvertisement,
} from '../api/advertisement.api';
import {
  expiredPromoSchedules,
  isAdvertisementExpired,
  loadPromoSchedules,
  removePromoSchedule,
  savePromoSchedules,
  shouldActivatePromoItem,
  shouldDeactivatePromoItem,
  upsertPromoSchedule,
} from '../domain/advertisement';

/**
 * Keeps promo menu items in sync with their advertisements:
 * - an item stays INACTIVE while its ad waits for Super Admin approval;
 * - once the admin approves the ad (and it is switched on), the item is
 *   activated automatically (`PUT /api/MenuItem/SetActive/{id}` → true);
 * - when the ad is switched off, un-approved, deleted, or its duration
 *   ends, the item is deactivated again and the ad is switched off, so
 *   the offer disappears everywhere without the cashier remembering.
 */
export function PromoExpiryWatcher() {
  const { scope } = useStore();
  const { toast } = useToast();
  const { t } = useI18n();

  useEffect(() => {
    if (!scope) return;
    let cancelled = false;

    const tick = async () => {
      const schedules = loadPromoSchedules().filter((item) => item.storeId === scope.storeId);

      let ads: Awaited<ReturnType<typeof getStoreAdvertisements>> | null = null;
      try {
        ads = await getStoreAdvertisements(scope);
      } catch {
        ads = null; // Transient failure — expiry by clock below still applies.
      }
      if (cancelled) return;
      const adsById = new Map((ads ?? []).map((ad) => [ad.id, ad]));

      // 0) Schedule-independent activation. Promo schedules live in this
      // browser's localStorage: clear the storage, switch devices, or
      // submit the ad from the mobile app and no schedule exists — the
      // old early-return then left the promo item INACTIVE forever even
      // though its ad was approved and live, so the offer never opened
      // in the store. Activation from ad state alone is safe (SetActive
      // true is idempotent for regular items) and needs no schedule.
      if (ads !== null) {
        for (const ad of ads) {
          if (cancelled) return;
          if (ad.isApproved && ad.isActive && ad.menuItemId && !isAdvertisementExpired(ad)) {
            await setPromoItemActive(scope, ad.menuItemId, true).catch(() => undefined);
          }
        }
      }

      // 1) Activation/deactivation sync for unexpired schedules.
      for (const schedule of schedules) {
        if (cancelled) return;
        if (schedule.endsAt <= Date.now()) continue;
        const ad = adsById.get(schedule.advertisementId);
        if (!ad) {
          // The ad is gone (deleted by the Owner or the admin): hide the
          // item if it was ever switched on, then drop the schedule.
          if (ads !== null) {
            if (schedule.itemActivated) {
              await setPromoItemActive(scope, schedule.menuItemId, false).catch(() => undefined);
            }
            savePromoSchedules(
              removePromoSchedule(loadPromoSchedules(), scope.storeId, schedule.advertisementId),
            );
          }
          continue;
        }
        try {
          if (shouldActivatePromoItem(schedule, ad)) {
            await setPromoItemActive(scope, schedule.menuItemId, true);
            savePromoSchedules(
              upsertPromoSchedule(loadPromoSchedules(), { ...schedule, itemActivated: true }),
            );
            toast(t('ads.activatedToast'), 'success');
          } else if (shouldDeactivatePromoItem(schedule, ad)) {
            await setPromoItemActive(scope, schedule.menuItemId, false);
            savePromoSchedules(
              upsertPromoSchedule(loadPromoSchedules(), { ...schedule, itemActivated: false }),
            );
          }
        } catch {
          // Retry next tick — never change the schedule on failure.
        }
      }

      // 2) Expiry: deactivate the item and switch the ad off.
      const expired = expiredPromoSchedules(loadPromoSchedules(), scope.storeId);
      for (const schedule of expired) {
        if (cancelled) return;
        try {
          await setPromoItemActive(scope, schedule.menuItemId, false);
        } catch {
          continue; // Retry next tick — never drop the schedule on failure.
        }
        try {
          const ad = adsById.get(schedule.advertisementId);
          if (ad?.isActive && ad.menuItemId) {
            await updateAdvertisement(scope, ad.id, {
              imageUrl: ad.imageUrl,
              description: ad.description,
              menuItemId: ad.menuItemId,
              durationHours: Math.max(1, ad.durationHours),
              isActive: false,
            });
          }
        } catch {
          // The item is already hidden; ad toggle is best-effort here.
        }
        savePromoSchedules(
          removePromoSchedule(loadPromoSchedules(), scope.storeId, schedule.advertisementId),
        );
        toast(t('ads.expiredToast'), 'info');
      }
    };

    void tick();
    const interval = window.setInterval(() => void tick(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [scope, toast, t]);

  return null;
}
