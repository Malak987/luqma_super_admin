import { expect, it } from 'vitest';
import type { Order } from '../features/orders/domain/order';
import {
  analyzeOrders,
  buildDailySeries,
} from '../features/overview/domain/analytics';
import { buildReportSheets } from '../features/overview/domain/report';
import { calculateCommissionStats } from '../features/commission/domain/commission';

const storeId = '11af08ba-0a33-485c-8c37-2bf190c6ad03';

function order(partial: Partial<Order>): Order {
  return {
    id: '11af08ba-0a33-485c-8c37-2bf190c6ad10',
    orderNumber: null,
    storeId,
    customerName: 'Customer',
    orderType: 'delivery',
    status: 'delivered',
    lines: [],
    subtotal: 100,
    deliveryFee: 30,
    serviceFee: null,
    discount: null,
    total: 130,
    createdAt: '2026-12-03T19:30:00.000Z',
    address: null,
    notes: null,
    paymentMethod: null,
    commissionRate: 5,
    commissionAmount: 5,
    isCommissionCollected: false,
    ...partial,
  };
}

const now = new Date('2026-12-03T21:00:00');
const orders: Order[] = [
  order({
    status: 'delivered',
    createdAt: '2026-12-03T19:30:00',
    subtotal: 155,
    total: 185,
    commissionAmount: 7.75,
    lines: [
      {
        name: 'Wings',
        nameAr: 'أجنحة',
        nameEn: 'Wings',
        quantity: 2,
        unitPrice: 62.5,
        addons: [{ nameAr: 'بطاطس', nameEn: 'Fries', price: 30 }],
      },
      { name: 'Cola item', nameAr: 'كولا', nameEn: 'Cola', quantity: 1, unitPrice: 30 },
    ],
  }),
  order({
    status: 'delivered',
    orderType: 'dine_in',
    deliveryFee: 0,
    createdAt: '2026-12-03T19:45:00',
    subtotal: 310,
    total: 310,
    commissionAmount: 15.5,
    lines: [{ name: 'Chicken', nameAr: 'فرخة', nameEn: 'Chicken', quantity: 1, unitPrice: 310 }],
  }),
  order({
    status: 'cancelled',
    orderType: 'pickup',
    deliveryFee: 0,
    createdAt: '2026-12-03T10:00:00',
    subtotal: 125,
    total: 125,
    commissionAmount: 6.25,
    lines: [{ name: 'Wings', nameAr: 'أجنحة', nameEn: 'Wings', quantity: 5, unitPrice: 25 }],
  }),
  order({
    status: 'pending',
    createdAt: '2026-12-02T20:15:00',
    subtotal: 185,
    total: 215,
    commissionAmount: 9.25,
    lines: [
      {
        name: 'Wings',
        nameAr: 'أجنحة',
        nameEn: 'Wings',
        quantity: 1,
        unitPrice: 185,
        addons: [{ nameAr: 'بطاطس', nameEn: 'Fries', price: 30 }],
      },
    ],
  }),
];

it('computes real KPIs, best/least items, top addon and the true peak hour', () => {
  const a = analyzeOrders(orders, now);
  expect(a.totalOrders).toBe(4);
  expect(a.deliveredOrders).toBe(2);
  expect(a.cancelledOrders).toBe(1);
  expect(a.todayOrders).toBe(3);
  // Cancelled orders never count as revenue: 185 + 310 + 215.
  expect(a.totalRevenue).toBe(710);
  expect(a.averageOrderValue).toBeCloseTo(710 / 3);
  // Wings sold 2 + 1 = 3 times (the cancelled x5 order is excluded).
  expect(a.bestItem?.nameEn).toBe('Wings');
  expect(a.bestItem?.quantity).toBe(3);
  // Least sold among sold items: Cola (1) vs Chicken (1) — lower revenue wins.
  expect(a.leastItem?.nameEn).toBe('Cola');
  expect(a.bestAddon?.nameEn).toBe('Fries');
  expect(a.bestAddon?.quantity).toBe(3);
  // Two orders at 19:xx local — that is the real peak hour.
  expect(a.peakHour).toBe(19);
  expect(a.peakHourOrders).toBe(2);
});

it('builds a daily revenue series with a previous-period comparison', () => {
  const a = analyzeOrders(orders, now);
  const series = buildDailySeries(a.revenueByDay, 7, now);
  expect(series.labels).toHaveLength(7);
  expect(series.current[6]).toBe(495); // today: 185 + 310
  expect(series.current[5]).toBe(215); // yesterday: pending order still counts (not cancelled)
  expect(series.previous.every((value) => value === 0)).toBe(true);
});

it('builds a professional multi-sheet Excel report model', () => {
  const analytics = analyzeOrders(orders, now);
  const commission = calculateCommissionStats(orders, null);
  const sheets = buildReportSheets({
    storeNameAr: 'ماروسكا',
    storeNameEn: 'Marouska',
    storeId,
    generatedAt: now,
    analytics,
    commission,
    orders,
    averageRating: 5,
    ratingsCount: 1,
  });

  expect(sheets.map((sheet) => sheet.name)).toEqual([
    'الملخص التنفيذي',
    'المبيعات اليومية',
    'تحليل الأصناف',
    'الإضافات',
    'الحالات والأنواع',
    'ساعات الذروة',
    'العمولة والتحصيل',
    'تفاصيل الطلبات',
  ]);

  const summary = sheets[0];
  expect(summary.tables.map((table) => table.title)).toContain('مؤشرات الأداء الرئيسية');
  expect(JSON.stringify(summary.tables)).toContain('ماروسكا');

  const itemsSheet = sheets.find((sheet) => sheet.name === 'تحليل الأصناف')!;
  expect(JSON.stringify(itemsSheet.tables[0].rows)).toContain('الأفضل مبيعًا');

  // The daily sheet ends with a totals row.
  const daily = sheets.find((sheet) => sheet.name === 'المبيعات اليومية')!;
  expect(daily.tables[0].totalLastRow).toBe(true);
  expect(daily.tables[0].rows).toHaveLength(91);

  // Cancelled orders are excluded from collection in the details sheet.
  const details = sheets.find((sheet) => sheet.name === 'تفاصيل الطلبات')!;
  expect(JSON.stringify(details.tables[0].rows)).toContain('مستبعدة (ملغي)');
});
