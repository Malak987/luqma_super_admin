import { afterEach, expect, it, vi } from 'vitest';
import {
  createAdvertisement,
  getStoreAdvertisements,
  mapAdvertisement,
} from '../features/advertisements/api/advertisement.api';
import {
  advertisementDisplayStatus,
  advertisementRemainingMs,
  expiredPromoSchedules,
  isAdvertisementExpired,
  shouldActivatePromoItem,
  shouldDeactivatePromoItem,
  upsertPromoSchedule,
  type AdvertisementData,
} from '../features/advertisements/domain/advertisement';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import { createVerifiedOwnerStoreScope } from '../features/store/domain/ownership';

const ownerId = 'b7e4c1a9-2d6f-4b8e-9a30-6c5f1d3e7b44';
const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const otherStoreId = '11af08ba-0a33-485c-8c37-2bf190c6ad99';
const adId = '11af08ba-0a33-485c-8c37-2bf190c6ad30';
const itemId = 'b8e0b9af-92aa-4c9d-b463-72ce26b428b6';
const scope = createVerifiedOwnerStoreScope({ storeId, ownerId }, ownerId);

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiAuth();
});

it('maps an own-store advertisement and computes its remaining time', () => {
  const ad = mapAdvertisement(
    {
      id: adId,
      storeId,
      imageUrl: 'https://images.example/ad.jpg',
      description: '٢ قطعة بروست + قطعة مجانًا بـ 150 بدل 180',
      menuItemId: itemId,
      menuItemNameAr: 'عرض البروست',
      durationHours: 6,
      isActive: true,
      createdDateTime: '2026-12-03T10:00:00.000Z',
    },
    scope,
  );
  expect(ad.menuItemId).toBe(itemId);
  expect(ad.durationHours).toBe(6);
  const twoHoursIn = Date.parse('2026-12-03T12:00:00.000Z');
  expect(advertisementRemainingMs(ad, twoHoursIn)).toBe(4 * 3_600_000);
  expect(isAdvertisementExpired(ad, twoHoursIn)).toBe(false);
  expect(isAdvertisementExpired(ad, Date.parse('2026-12-03T16:00:01.000Z'))).toBe(true);
});

it('rejects an advertisement that belongs to another restaurant', () => {
  expect(() =>
    mapAdvertisement({ id: adId, storeId: otherStoreId, durationHours: 1, isActive: true }, scope),
  ).toThrowError(/another restaurant/);
});

it('creates ads with the verified storeId only (never a foreign store)', async () => {
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  let sentBody: unknown = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/Advertisement/Create');
      sentBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          isSucceeded: true,
          data: { id: adId, storeId, menuItemId: itemId, durationHours: 24, isActive: true },
        }),
        { status: 200 },
      );
    }),
  );

  const ad = await createAdvertisement(scope, {
    imageUrl: 'https://images.example/ad.jpg',
    description: 'عرض',
    menuItemId: itemId,
    durationHours: 24,
    isActive: true,
  });
  expect(ad.id).toBe(adId);
  expect(sentBody).toMatchObject({ storeId, menuItemId: itemId, durationHours: 24, isActive: true });
});

it('tracks promo schedules and finds the expired ones per store', () => {
  const schedule = {
    storeId,
    advertisementId: adId,
    menuItemId: itemId,
    endsAt: 1_000,
    itemActivated: false,
  };
  const list = upsertPromoSchedule([], schedule);
  expect(list).toHaveLength(1);
  expect(expiredPromoSchedules(list, storeId, 999)).toHaveLength(0);
  expect(expiredPromoSchedules(list, storeId, 1_000)).toHaveLength(1);
  expect(expiredPromoSchedules(list, otherStoreId, 2_000)).toHaveLength(0);
});

const adBase: AdvertisementData = {
  id: adId,
  storeId,
  imageUrl: null,
  description: 'عرض',
  menuItemId: itemId,
  menuItemNameAr: null,
  menuItemNameEn: null,
  durationHours: 6,
  isActive: true,
  isApproved: false,
  createdAt: '2026-12-03T10:00:00.000Z',
};

it('reads the admin-approval state from the DTO (pending by default)', () => {
  const raw = {
    id: adId,
    storeId,
    menuItemId: itemId,
    durationHours: 6,
    isActive: true,
    createdDateTime: '2026-12-03T10:00:00.000Z',
  };
  expect(mapAdvertisement({ ...raw, isApproved: false }, scope).isApproved).toBe(false);
  expect(mapAdvertisement({ ...raw, isApproved: true }, scope).isApproved).toBe(true);
  expect(mapAdvertisement({ ...raw, approvalStatus: 'Approved' }, scope).isApproved).toBe(true);
  expect(mapAdvertisement({ ...raw, approvalStatus: 'Pending' }, scope).isApproved).toBe(false);
  // Legacy DTOs without any approval field count as decided.
  expect(mapAdvertisement(raw, scope).isApproved).toBe(true);
});

it('classifies ads as pending / live / off / expired for the Owner list', () => {
  const during = Date.parse('2026-12-03T12:00:00.000Z');
  expect(advertisementDisplayStatus({ ...adBase, isApproved: false }, during)).toBe('pending');
  expect(advertisementDisplayStatus({ ...adBase, isApproved: true }, during)).toBe('live');
  expect(advertisementDisplayStatus({ ...adBase, isApproved: true, isActive: false }, during)).toBe('off');
  expect(advertisementDisplayStatus({ ...adBase, isApproved: true }, Date.parse('2026-12-03T17:00:00.000Z'))).toBe('expired');
});

it('activates the promo item only after approval, and hides it when the ad stops', () => {
  const schedule = { itemActivated: false, endsAt: Date.parse('2026-12-03T16:00:00.000Z') };
  const during = Date.parse('2026-12-03T12:00:00.000Z');
  expect(shouldActivatePromoItem(schedule, { ...adBase, isApproved: false }, during)).toBe(false);
  expect(shouldActivatePromoItem(schedule, { ...adBase, isApproved: true }, during)).toBe(true);
  expect(shouldActivatePromoItem({ ...schedule, itemActivated: true }, { ...adBase, isApproved: true }, during)).toBe(false);
  expect(shouldActivatePromoItem(schedule, { ...adBase, isApproved: true }, Date.parse('2026-12-03T16:30:00.000Z'))).toBe(false);
  expect(shouldDeactivatePromoItem({ itemActivated: true }, { ...adBase, isApproved: true, isActive: false })).toBe(true);
  expect(shouldDeactivatePromoItem({ itemActivated: true }, { ...adBase, isApproved: false })).toBe(true);
  expect(shouldDeactivatePromoItem({ itemActivated: false }, { ...adBase, isApproved: true, isActive: false })).toBe(false);
});

it('loads the store management list (including pending ads) for the verified store only', async () => {
  configureApiAuth({ getToken: () => 'synthetic-test-token' });
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(
        JSON.stringify({
          isSucceeded: true,
          data: {
            items: [
              {
                id: adId,
                storeId,
                menuItemId: itemId,
                durationHours: 6,
                isActive: true,
                isApproved: false,
                createdDateTime: '2026-12-03T10:00:00.000Z',
              },
            ],
            pageNumber: 1,
            totalPages: 1,
            totalCount: 1,
          },
        }),
        { status: 200 },
      );
    }),
  );

  const list = await getStoreAdvertisements(scope);
  expect(list).toHaveLength(1);
  expect(list[0].isApproved).toBe(false);
  expect(urls[0]).toContain('/api/Advertisement/GetStoreAdvertisements');
  expect(urls[0]).toContain(`storeId=${storeId}`);

  await getStoreAdvertisements(scope, { isApproved: false });
  expect(urls[1]).toContain('isApproved=false');
});
