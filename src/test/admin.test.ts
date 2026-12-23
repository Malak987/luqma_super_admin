import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureApiAuth, resetApiAuth } from '../lib/api/client';
import {
  approveAdvertisement,
  archiveUser,
  unarchiveUser,
  collectCommission,
  confirmUserPhoneNumber,
  createAdvertisement,
  createCuisine,
  createOffer,
  deleteOffer,
  createStore,
  getAllUsers,
  getCuisines,
  getMainCategories,
  getMenuItemsByCategory,
  getOfferById,
  getOffers,
  setStoreActive,
  updateCommissionRate,
  updateCuisine,
  updateOffer,
  updateStore,
} from '../features/admin/api/admin.api';
import { resetPassword } from '../features/auth/api/auth.api';
import {
  adDisplayStatus,
  mergeAdvertisements,
  parseAdminAd,
  parsePlatformOffer,
  parseAdminUser,
  parseCommissionCollection,
  parseCommissionStoreSummary,
  parsePaged,
  parsePlatformOrder,
  parseStoreRatings,
} from '../features/admin/domain/admin';
import { formatShortDate } from '../lib/format';

const STORE_ID = '11af08ba-0a33-485c-8c37-2bf190c6ad03';
const AD_ID = '22bf08ba-0a33-485c-8c37-2bf190c6ad04';

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiAuth();
});

function envelope(data: unknown) {
  return { message: 'Success', isSucceeded: true, timestamp: '2026-12-03T00:00:00Z', data };
}

function stubFetch(handler: (url: string, init: RequestInit) => unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  configureApiAuth({ getToken: () => 'synthetic-admin-token' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(handler(url, init)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  return calls;
}

describe('Super Admin API wiring', () => {
  it('approves an advertisement with an empty-body PUT to Approve/{id}', async () => {
    const calls = stubFetch(() => envelope(null));
    await approveAdvertisement(AD_ID);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://luqma-api.runasp.net/api/Advertisement/Approve/${AD_ID}`);
    expect(calls[0].init.method).toBe('PUT');
    // Explicit {} — a truly body-less PUT gets 411 from the host.
    expect(JSON.parse(String(calls[0].init.body))).toEqual({});
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer synthetic-admin-token',
    );
  });

  it('collects commission with the Collect/{storeId} notes body', async () => {
    const calls = stubFetch(() => envelope(null));
    await collectCommission(STORE_ID, 'cash at office');
    expect(calls[0].url).toBe(`https://luqma-api.runasp.net/api/Commission/Collect/${STORE_ID}`);
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ notes: 'cash at office' });
  });

  it('archives users and toggles stores/rates through the admin endpoints', async () => {
    const calls = stubFetch(() => envelope(null));
    await archiveUser('user-9');
    await setStoreActive(STORE_ID, false);
    await updateCommissionRate(7.5);
    expect(calls[0].url).toContain('/api/Account/ArchiveUser/user-9');
    expect(calls[0].init.method).toBe('POST');
    // Same 411 guard as ConfirmPhoneNumber: archive must send `{}` too.
    expect(calls[0].init.body).toBe('{}');
    expect(calls[1].url).toContain(`/api/Store/SetActive/${STORE_ID}`);
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ isActive: false });
    expect(calls[2].url).toContain('/api/Commission/UpdateRate');
    expect(JSON.parse(calls[2].init.body as string)).toEqual({ commissionPercentage: 7.5 });
  });

  it('creates a restaurant with GPS coordinates, hours, price level and cuisines', async () => {
    const calls = stubFetch(() => envelope(null));
    await createStore({
      nameAr: 'ماروسكا',
      nameEn: 'Marouska',
      phoneNumber: '01000000000',
      address: 'جرجا',
      descriptionAr: '',
      descriptionEn: '',
      mainCategoryId: null,
      ownerEmail: 'owner@example.com',
      ownerPassword: 'secret-value',
      deliveryFee: 15,
      deliveryTimeMinutes: 30,
      iconUrl: '/images/stores/m.png',
      openTime: '09:00',
      closeTime: '23:00',
      priceLevel: 2,
      latitude: 26.3376,
      longitude: 31.8897,
      cuisineIds: ['c1', 'c2'],
    });
    expect(calls[0].url).toBe('https://luqma-api.runasp.net/api/Store/Create');
    expect(calls[0].init.method).toBe('POST');
    const body = JSON.parse(calls[0].init.body as string) as Record<string, unknown>;
    expect(body.latitude).toBe(26.3376);
    expect(body.longitude).toBe(31.8897);
    expect(body.cuisineIds).toEqual(['c1', 'c2']);
    expect(body.openTime).toBe('09:00');
    expect(body.priceLevel).toBe(2);
  });

  it('re-links a restaurant owner on update only when credentials are provided', async () => {
    const calls = stubFetch(() => envelope(null));
    await updateStore(STORE_ID, {
      phoneNumber: '01000000009',
      ownerEmail: 'new-owner@example.com',
      ownerPassword: 'NewPass@456',
    });
    expect(calls[0].url).toBe(`https://luqma-api.runasp.net/api/Store/Update/${STORE_ID}`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      phoneNumber: '01000000009',
      ownerEmail: 'new-owner@example.com',
      ownerPassword: 'NewPass@456',
    });

    // A plain data edit must never touch the owner account.
    await updateStore(STORE_ID, { phoneNumber: '01000000008', ownerEmail: '', ownerPassword: '' });
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ phoneNumber: '01000000008' });
  });

  it('wires the Offer list, detail, create, update, and delete routes', async () => {
    const offerId = '7ddbaf9e-33fa-4d70-b3ec-1d60bf90864b';
    const input = {
      titleAr: 'خصم تجريبي',
      titleEn: 'Sample discount',
      startDate: '2026-12-01T00:00:00.000Z',
      endDate: '2026-12-31T23:59:00.000Z',
      discountPercentage: 10,
      isFreeDelivery: false,
      maxUsage: 100,
      isActive: true,
    };
    const calls = stubFetch((url) => {
      if (url.includes('/api/Offer/GetById/')) return envelope({ id: offerId, ...input, storeId: STORE_ID });
      if (url.includes('/api/Offer/GetAll')) return envelope([{ id: offerId, ...input, storeId: STORE_ID }]);
      return envelope(null);
    });

    await getOffers({ pageSize: 100 });
    await getOfferById(offerId);
    await createOffer(STORE_ID, input);
    await updateOffer(offerId, input);
    await deleteOffer(offerId);

    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ['GET', 'https://luqma-api.runasp.net/api/Offer/GetAll?pageNumber=1&pageSize=100'],
      ['GET', `https://luqma-api.runasp.net/api/Offer/GetById/${offerId}`],
      ['POST', 'https://luqma-api.runasp.net/api/Offer/Create'],
      ['PUT', `https://luqma-api.runasp.net/api/Offer/Update/${offerId}`],
      ['DELETE', `https://luqma-api.runasp.net/api/Offer/Delete/${offerId}`],
    ]);
    expect(JSON.parse(calls[2].init.body as string)).toEqual({ storeId: STORE_ID, ...input });
    expect(JSON.parse(calls[3].init.body as string)).toEqual(input);
  });

  it('loads main categories and cuisines, preserving a cuisine mainCategoryId from the response', async () => {
    const categoryId = '7ddbaf9e-33fa-4d70-b3ec-1d60bf90864b';
    const cuisineId = '8ddbaf9e-33fa-4d70-b3ec-1d60bf90864c';
    const calls = stubFetch((url) => url.includes('/Cuisine/GetAll')
      ? envelope([{ id: cuisineId, nameAr: 'شرقي', nameEn: 'Oriental', mainCategoryId: categoryId }])
      : envelope([{ id: categoryId, nameAr: 'مطاعم', nameEn: 'Restaurants' }]),
    );
    const [categories, cuisines] = await Promise.all([getMainCategories(), getCuisines()]);
    expect(calls.map((call) => call.url)).toEqual([
      'https://luqma-api.runasp.net/api/MainCategory/GetAll',
      'https://luqma-api.runasp.net/api/Cuisine/GetAll',
    ]);
    expect(cuisines[0].mainCategoryId).toBe(categoryId);
    expect(categories[0].id).toBe(categoryId);
  });

  it('POSTs the required mainCategoryId when creating a cuisine and includes it on updates', async () => {
    const categoryId = '7ddbaf9e-33fa-4d70-b3ec-1d60bf90864b';
    const cuisineId = '8ddbaf9e-33fa-4d70-b3ec-1d60bf90864c';
    const body = {
      nameAr: 'شرقي',
      nameEn: 'Oriental',
      imageUrl: '/images/cuisines/oriental.webp',
      displayOrder: 4,
      isActive: true,
      mainCategoryId: categoryId,
    };
    const calls = stubFetch(() => envelope({ id: cuisineId, ...body }));
    await createCuisine(body);
    await updateCuisine(cuisineId, body);
    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ['POST', 'https://luqma-api.runasp.net/api/Cuisine/Create'],
      ['PUT', `https://luqma-api.runasp.net/api/Cuisine/Update/${cuisineId}`],
    ]);
    expect(JSON.parse(calls[0].init.body as string)).toEqual(body);
    expect(JSON.parse(calls[1].init.body as string)).toEqual(body);
  });

  it('does not send a cuisine mutation without a valid main-category UUID', async () => {
    const calls = stubFetch(() => envelope(null));
    await expect(createCuisine({
      nameAr: 'شرقي', nameEn: 'Oriental', imageUrl: null, displayOrder: 0,
      isActive: true, mainCategoryId: '',
    })).rejects.toMatchObject({ kind: 'invalid-request' });
    expect(calls).toHaveLength(0);
  });

  it('confirms a customer phone with POST ConfirmPhoneNumber/{id} and an explicit empty JSON body', async () => {
    // Regression guard: the live host rejects body-less POSTs with 411
    // Length Required, so the confirm MUST carry `{}` (see admin.api.ts).
    const calls = stubFetch(() => envelope(null));
    await confirmUserPhoneNumber('user-42');
    expect(calls[0].url).toBe('https://luqma-api.runasp.net/api/Account/ConfirmPhoneNumber/user-42');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBe('{}');
    expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('unarchives a user with POST UnarchiveUser/{id} and an explicit empty JSON body', async () => {
    const calls = stubFetch(() => envelope(null));
    await unarchiveUser('user-42');
    expect(calls[0].url).toBe('https://luqma-api.runasp.net/api/Account/UnarchiveUser/user-42');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBe('{}');
    expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('creates an advertisement for a store item and lists items by category', async () => {
    const calls = stubFetch(() => envelope(null));
    await createAdvertisement({
      imageUrl: '/images/ads/a.png',
      description: '2+1 free',
      storeId: STORE_ID,
      menuItemId: 'item-1',
      durationHours: 24,
      isActive: true,
    });
    expect(calls[0].url).toBe('https://luqma-api.runasp.net/api/Advertisement/Create');
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({
      storeId: STORE_ID,
      menuItemId: 'item-1',
      durationHours: 24,
    });

    await getMenuItemsByCategory('cat-9');
    expect(calls[1].url).toBe('https://luqma-api.runasp.net/api/MenuItem/GetByCategory/cat-9');
  });

  it('resets a password with email + otp + newPassword, without auth', async () => {
    const calls = stubFetch(() => envelope(null));
    await resetPassword('boss@example.com', '123456', 'new-secret');
    expect(calls[0].url).toBe('https://luqma-api.runasp.net/api/Account/ResetPassword');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      email: 'boss@example.com',
      otp: '123456',
      newPassword: 'new-secret',
    });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('parses GetAllUsers rows tolerantly', async () => {
    stubFetch(() =>
      envelope([
        { id: 'u1', userName: 'Boss', email: 'boss@example.com', role: 'SuperAdmin', isArchived: false },
        { userId: 'u2', name: 'Owner One', email: 'o@example.com', role: 1 },
        { nope: true },
      ]),
    );
    const users = await getAllUsers();
    expect(users).toHaveLength(2);
    expect(users[0]).toMatchObject({ id: 'u1', userName: 'Boss', role: 'SuperAdmin' });
    expect(users[1]).toMatchObject({ id: 'u2', userName: 'Owner One' });
  });
});

describe('Super Admin domain parsing', () => {
  it('treats unapproved ads as pending and approved+inactive as off', () => {
    const pending = parseAdminAd({ id: AD_ID, isApproved: false, isActive: true });
    const off = parseAdminAd({ id: AD_ID, isApproved: true, isActive: false });
    const live = parseAdminAd({ id: AD_ID, approvalStatus: 'approved', isActive: true });
    expect(pending && adDisplayStatus(pending)).toBe('pending');
    expect(off && adDisplayStatus(off)).toBe('approved-off');
    expect(live && adDisplayStatus(live)).toBe('live');
  });

  it('merges pending store-list ads into the approved public feed without duplicates', () => {
    const liveAd = parseAdminAd({ id: AD_ID, isApproved: true, isActive: true });
    const pendingAd = parseAdminAd({
      id: 'db4d805f-748e-4d8a-83a6-8f4aacf60616',
      storeId: '11af08ba-0a33-485c-8c37-2bf190c6ad03',
      isApproved: false,
      isActive: true,
    });
    expect(liveAd && pendingAd).toBeTruthy();
    if (!liveAd || !pendingAd) return;
    const merged = mergeAdvertisements([liveAd], [liveAd, pendingAd]);
    expect(merged.map((ad) => ad.id)).toEqual([liveAd.id, pendingAd.id]);
    expect(adDisplayStatus(merged[1])).toBe('pending');
  });

  it('parses a platform offer with usage and running state', () => {
    const offer = parsePlatformOffer({
      id: '7ddbaf9e-33fa-4d70-b3ec-1d60bf90864b',
      storeId: '7edbf274-4e0e-4cc1-a051-a7a37726cbda',
      storeNameAr: 'وصاية',
      titleAr: 'اختبار offer',
      discountPercentage: 20,
      isFreeDelivery: true,
      maxUsage: 15,
      usedCount: 0,
      remainingUsage: 15,
      isActive: true,
      isRunning: true,
    });
    expect(offer?.discountPercentage).toBe(20);
    expect(offer?.isRunning).toBe(true);
    expect(offer?.remainingUsage).toBe(15);
  });

  it('parses paged envelopes and bare arrays identically', () => {
    const parse = (record: Record<string, unknown>) =>
      typeof record.id === 'string' ? { id: record.id } : null;
    expect(parsePaged({ items: [{ id: 'a' }], totalCount: 9 }, parse)).toEqual({
      items: [{ id: 'a' }],
      total: 9,
    });
    expect(parsePaged([{ id: 'b' }], parse)).toEqual({ items: [{ id: 'b' }], total: 1 });
  });

  it('maps numeric order statuses and counts items', () => {
    const order = parsePlatformOrder({
      id: 'o1',
      status: 4,
      orderType: 2,
      total: '215',
      items: [{ quantity: 2 }, { quantity: 1 }],
      createdAt: '2026-12-03T10:00:00Z',
    });
    expect(order?.status).toBe('on_the_way');
    expect(order?.orderType).toBe('delivery');
    expect(order?.total).toBe(215);
    expect(order?.itemsCount).toBe(3);
  });

  it('parses the LIVE order DTO shape (createdDateTime / customerPhoneNumber / totalAmount)', () => {
    // Exact field names verified live with a Super Admin token.
    const order = parsePlatformOrder({
      id: 'o2',
      customerName: 'Ahmed',
      customerPhoneNumber: '01012345678',
      status: 0,
      orderType: 2,
      totalAmount: 155,
      createdDateTime: '2026-12-03T10:00:00Z',
      items: [{ quantity: 1 }],
    });
    expect(order?.customerPhone).toBe('01012345678');
    expect(order?.total).toBe(155);
    expect(order?.createdAt).toBe('2026-12-03T10:00:00.000Z');
  });

  it('parses the LIVE user DTO shape (name / createAt)', () => {
    const user = parseAdminUser({
      id: 'u9',
      name: 'Boss',
      email: 'boss@example.com',
      role: 'SuperAdmin',
      isArchived: false,
      phoneNumber: '01012345678',
      phoneNumberConfirmed: true,
      createAt: '2026-11-27T04:25:22Z',
    });
    expect(user?.userName).toBe('Boss');
    expect(user?.phoneNumberConfirmed).toBe(true);
    expect(user?.createdAt).toBe('2026-11-27T04:25:22.000Z');
  });

  it('reads ratings aggregates from the rating rows (storeAverageRating)', () => {
    const ratings = parseStoreRatings({
      items: [
        {
          id: 'r1',
          userName: 'malak',
          rating: 5,
          comment: 'great',
          createdDateTime: '2026-12-02T10:00:00Z',
          storeAverageRating: 5,
          storeRatingsCount: 1,
        },
      ],
      totalCount: 1,
    });
    expect(ratings.average).toBe(5);
    expect(ratings.count).toBe(1);
    expect(ratings.entries[0]?.createdAt).toBe('2026-12-02T10:00:00.000Z');
  });
});

describe('Super Admin commissions — live shapes (2026-12-03)', () => {
  it('parses store summaries and collection history, and their dates render without throwing', () => {
    // The exact field names the production API returns. A store that was
    // collected from has lastCollectedAt set and the history carries
    // collectedAt — the two values that used to crash the تحصيل screen.
    const summaries = parsePaged(
      {
        items: [
          {
            storeId: STORE_ID,
            storeNameAr: 'ماروسكا',
            storeNameEn: 'Marouska',
            pendingCommission: 0,
            pendingOrdersCount: 0,
            totalCollectedCommission: 92.75,
            collectionsCount: 1,
            lastCollectedAt: '2026-12-03T19:11:41.230563Z',
            isAllCollected: true,
          },
        ],
        pageNumber: 1,
        totalCount: 1,
      },
      parseCommissionStoreSummary,
    );
    expect(summaries.items).toHaveLength(1);
    expect(formatShortDate(summaries.items[0].lastCollectedAt!, 'en')).toContain('3');

    const history = parsePaged(
      {
        items: [
          {
            id: 'ade8726f-fa22-481c-b6c4-3b7bcdf74e09',
            storeId: STORE_ID,
            storeNameAr: 'ماروسكا',
            storeNameEn: 'Marouska',
            collectedAmount: 92.75,
            ordersCount: 11,
            collectedAt: '2026-12-03T19:11:41.230563Z',
            notes: null,
          },
        ],
        pageNumber: 1,
        totalCount: 1,
      },
      parseCommissionCollection,
    );
    expect(history.items[0].amount).toBe(92.75);
    expect(formatShortDate(history.items[0].collectedAt!, 'en')).toContain('3');
  });
});

describe('Platform analytics (overview / per-store orders)', () => {
  const liveOrder = (overrides: Record<string, unknown>) => ({
    customerName: 'malak',
    customerPhoneNumber: '01229361950',
    storeId: STORE_ID,
    storeNameAr: 'ماروسكا',
    storeNameEn: 'Marouska',
    orderType: 2,
    subTotal: 125,
    deliveryFee: 30,
    totalAmount: 155,
    commissionRate: 5,
    commissionAmount: 6.25,
    createdDateTime: '2026-12-03T15:58:01.408212Z',
    items: [
      { nameAr: 'أجنحة', nameEn: 'Wings', unitPrice: 125, quantity: 1, lineTotal: 125 },
      { nameAr: 'كولا', nameEn: 'Cola', unitPrice: 15, quantity: 2, lineTotal: 30 },
    ],
    ...overrides,
  });

  it('parses order lines and aggregates per-store sales, top items and store summary', async () => {
    const { parsePlatformOrder } = await import('../features/admin/domain/admin');
    const { summarizeStoreSales, topOrderedItems, storeSalesSummary } = await import(
      '../features/admin/domain/analytics'
    );
    const orders = [
      parsePlatformOrder(liveOrder({ id: 'o1', status: 5 }))!,
      parsePlatformOrder(
        liveOrder({
          id: 'o2',
          status: 5,
          totalAmount: 310,
          items: [{ nameAr: 'أجنحة', nameEn: 'Wings', unitPrice: 125, quantity: 2, lineTotal: 250 }],
        }),
      )!,
      parsePlatformOrder(liveOrder({ id: 'o3', status: 6 }))!, // cancelled — excluded
      parsePlatformOrder(liveOrder({ id: 'o4', status: 0 }))!, // pending — sale, no revenue
    ];
    expect(orders[0].lines).toHaveLength(2);
    expect(orders[0].itemsCount).toBe(3);

    const sales = summarizeStoreSales(orders);
    expect(sales).toHaveLength(1);
    expect(sales[0].ordersCount).toBe(3);
    expect(sales[0].deliveredCount).toBe(2);
    expect(sales[0].revenue).toBe(465);
    expect(sales[0].averageOrderValue).toBe(232.5);

    const items = topOrderedItems(orders, 5);
    expect(items[0].nameEn).toBe('Wings');
    // Wings: 1 (delivered) + 2 (delivered) + 1 (pending) = 4 — cancelled excluded.
    expect(items[0].quantity).toBe(4);

    const summary = storeSalesSummary(orders);
    expect(summary.ordersCount).toBe(3);
    expect(summary.commissionEarned).toBeCloseTo(18.75);
  });

  it('counts new users in a window and orders them newest first', async () => {
    const { parseAdminUser } = await import('../features/admin/domain/admin');
    const { countUsersSince, newestUsers } = await import('../features/admin/domain/analytics');
    const users = [
      parseAdminUser({ id: 'u1', name: 'Old', role: 'User', createAt: '2026-11-20T00:00:00Z' })!,
      parseAdminUser({ id: 'u2', name: 'New', role: 'User', createAt: new Date().toISOString() })!,
      parseAdminUser({ id: 'u3', name: 'Older', role: 'Owner', createAt: '2026-10-01T00:00:00Z' })!,
    ];
    expect(countUsersSince(users, 7)).toBe(1);
    expect(newestUsers(users, 2).map((user) => user.id)).toEqual(['u2', 'u1']);
  });
});

describe('Main category update wiring (BUG-04 pending backend)', () => {
  it('PUTs to the conventional MainCategory Update route with the edit body', async () => {
    const { updateMainCategory } = await import('../features/admin/api/admin.api');
    const calls = stubFetch(() => envelope({}));
    await updateMainCategory('cat-1', {
      nameAr: 'مطاعم',
      nameEn: 'Restaurants',
      iconUrl: null,
      displayOrder: 2,
      isActive: true,
    });
    expect(calls[0].url).toBe('https://luqma-api.runasp.net/api/MainCategory/Update/cat-1');
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init.body)).displayOrder).toBe(2);
  });
});
