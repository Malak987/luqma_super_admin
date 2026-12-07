import { orderItemsCount, orderLineName, searchDisplayId, sortOrdersNewestFirst, type Order } from '../../orders/domain/order';
import { ORDER_STATUSES, ORDER_TYPES } from '../../orders/domain/orderStatus';
import type { CommissionStats } from '../../commission/domain/commission';
import { dayKey, salesName, type OverviewAnalytics } from './analytics';

export interface RestaurantReportInput {
  storeNameAr: string;
  storeNameEn: string;
  storeId: string;
  generatedAt: Date;
  analytics: OverviewAnalytics;
  commission: CommissionStats;
  orders: readonly Order[];
  averageRating: number | null;
  ratingsCount: number | null;
}

export type ReportCell = string | number | null;

export interface ReportTable {
  title: string;
  headers: string[];
  rows: ReportCell[][];
  /** Column widths in Excel characters. */
  widths: number[];
  /** Render the last row as a bold total row. */
  totalLastRow?: boolean;
}

export interface ReportSheet {
  name: string;
  tabColor: string;
  tables: ReportTable[];
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'قيد الانتظار',
  confirmed: 'تم التأكيد',
  preparing: 'قيد التحضير',
  ready: 'جاهز',
  on_the_way: 'في الطريق',
  delivered: 'تم التوصيل',
  cancelled: 'ملغي',
};

const TYPE_LABELS: Record<string, string> = {
  delivery: 'توصيل',
  pickup: 'استلام (تيك أواي)',
  dine_in: 'داخل المطعم (ترابيزة)',
};

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function hourLabel(hour: number): string {
  const suffix = hour < 12 ? 'ص' : 'م';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${suffix}`;
}

/**
 * Builds the restaurant report as structured sheet models (pure data — the
 * Excel renderer lives in `reportExcel.ts`). Eight sheets: executive
 * summary, daily sales, items, addons, statuses & types, peak hours,
 * commission ledger, and full order details.
 */
export function buildReportSheets(input: RestaurantReportInput): ReportSheet[] {
  const { analytics: a, commission: c, generatedAt } = input;
  const sortedOrders = sortOrdersNewestFirst([...input.orders]);

  // ---- Daily sales (last 90 days) ----
  const dailyRows: ReportCell[][] = [];
  let dailyOrdersTotal = 0;
  let dailyRevenueTotal = 0;
  for (let offset = 89; offset >= 0; offset -= 1) {
    const day = new Date(generatedAt);
    day.setDate(day.getDate() - offset);
    const key = dayKey(day);
    const ordersCount = a.ordersByDay[key] ?? 0;
    const revenue = a.revenueByDay[key] ?? 0;
    dailyOrdersTotal += ordersCount;
    dailyRevenueTotal += revenue;
    dailyRows.push([key, ordersCount, revenue, ordersCount > 0 ? revenue / ordersCount : 0]);
  }
  dailyRows.push(['الإجمالي (90 يوم)', dailyOrdersTotal, dailyRevenueTotal, dailyOrdersTotal > 0 ? dailyRevenueTotal / dailyOrdersTotal : 0]);

  const insightsRows: ReportCell[][] = [];
  if (a.bestItem) {
    insightsRows.push([
      'أفضل صنف مبيعًا',
      `${salesName(a.bestItem, 'ar')} — اتباع ${a.bestItem.quantity} مرة بـ ${a.bestItem.revenue.toFixed(2)} ج.م. حافظ على توفره وخليه في أول المنيو.`,
    ]);
  }
  if (a.leastItem) {
    insightsRows.push([
      'أقل صنف مبيعًا',
      `${salesName(a.leastItem, 'ar')} — اتباع ${a.leastItem.quantity} مرة بس. جرّب تجدّد صورته أو خصم بسيط أو باقة مع أفضل صنف قبل ما تشيله.`,
    ]);
  }
  if (a.bestAddon) {
    insightsRows.push([
      'أكثر إضافة مطلوبة',
      `${salesName(a.bestAddon, 'ar')} — اتطلبت ${a.bestAddon.quantity} مرة. متخليهاش تخلص وفكّر في كومبو يضمها.`,
    ]);
  }
  if (a.peakHour !== null) {
    insightsRows.push([
      'ساعة الذروة',
      `أغلب الطلبات بتيجي حوالين ${hourLabel(a.peakHour)} (${a.peakHourOrders} طلب). جهّز السائقين والمطبخ قبلها.`,
    ]);
  }

  return [
    {
      name: 'الملخص التنفيذي',
      tabColor: '7B1E28',
      tables: [
        {
          title: 'بيانات المطعم',
          headers: ['البند', 'القيمة'],
          widths: [34, 60],
          rows: [
            ['اسم المطعم (عربي)', input.storeNameAr],
            ['اسم المطعم (إنجليزي)', input.storeNameEn],
            ['معرّف المطعم', input.storeId],
            ['تاريخ إنشاء التقرير', generatedAt.toLocaleString('ar-EG')],
            ['متوسط التقييم', input.averageRating ?? '—'],
            ['عدد التقييمات', input.ratingsCount ?? '—'],
          ],
        },
        {
          title: 'مؤشرات الأداء الرئيسية',
          headers: ['المؤشر', 'القيمة'],
          widths: [34, 60],
          rows: [
            ['إجمالي المبيعات (ج.م)', a.totalRevenue],
            ['مبيعات الأصناف فقط (ج.م)', a.itemsRevenue],
            ['رسوم التوصيل المحصلة (ج.م)', a.deliveryRevenue],
            ['متوسط قيمة الطلب (ج.م)', a.averageOrderValue ?? 0],
            ['إجمالي الطلبات', a.totalOrders],
            ['طلبات مكتملة / تم توصيلها', a.deliveredOrders],
            ['طلبات قيد التنفيذ', a.inProgressOrders],
            ['طلبات ملغية', a.cancelledOrders],
            ['طلبات اليوم', a.todayOrders],
            ['طلبات الأبليكيشن (توصيل + استلام)', a.typeCounts.delivery + a.typeCounts.pickup],
            ['طلبات داخل المطعم (ترابيزات)', a.typeCounts.dine_in],
          ],
        },
        {
          title: 'رؤى ونصائح من مبيعاتك',
          headers: ['الرؤية', 'التفاصيل والنصيحة'],
          widths: [34, 90],
          rows: insightsRows.length > 0 ? insightsRows : [['لا توجد رؤى بعد', 'لسه مفيش مبيعات كفاية.']],
        },
        {
          title: 'تحصيل Luqma — ملخص سريع',
          headers: ['البند', 'القيمة'],
          widths: [34, 60],
          rows: [
            ['نسبة عمولة Luqma %', c.commissionRate ?? '—'],
            ['المطلوب تحصيله الآن (ج.م)', c.pendingCommission],
            ['عدد الطلبات غير المحصلة', c.pendingOrdersCount],
            ['عمولة الطلبات الملغية — مستبعدة (ج.م)', c.cancelledCommission],
            ['سبق تحصيله (ج.م)', c.collectedCommission],
            ['آخر تحصيل', c.lastCollectedAt ?? 'لم يتم التحصيل بعد'],
          ],
        },
      ],
    },
    {
      name: 'المبيعات اليومية',
      tabColor: '3F7D5A',
      tables: [
        {
          title: 'المبيعات اليومية — آخر 90 يوم',
          headers: ['التاريخ', 'عدد الطلبات', 'المبيعات (ج.م)', 'متوسط قيمة الطلب (ج.م)'],
          widths: [18, 16, 20, 24],
          rows: dailyRows,
          totalLastRow: true,
        },
      ],
    },
    {
      name: 'تحليل الأصناف',
      tabColor: 'C89F6A',
      tables: [
        {
          title: 'الأصناف مرتبة حسب الكمية المباعة (الطلبات غير الملغية)',
          headers: ['#', 'الصنف (عربي)', 'الصنف (إنجليزي)', 'الكمية المباعة', 'الإيراد (ج.م)', 'عدد الطلبات', 'حصة الكمية %', 'التصنيف'],
          widths: [6, 30, 30, 16, 16, 14, 14, 16],
          rows: a.items.map((item, index) => [
            index + 1,
            salesName(item, 'ar'),
            item.nameEn ?? '',
            item.quantity,
            item.revenue,
            item.orders,
            pct(item.quantity, a.items.reduce((sum, i) => sum + i.quantity, 0)),
            a.bestItem && item.key === a.bestItem.key
              ? 'الأفضل مبيعًا'
              : a.leastItem && item.key === a.leastItem.key
                ? 'الأقل مبيعًا'
                : '',
          ]),
        },
      ],
    },
    {
      name: 'الإضافات',
      tabColor: 'B5874F',
      tables: [
        {
          title: 'الإضافات مرتبة حسب مرات الطلب',
          headers: ['#', 'الإضافة (عربي)', 'الإضافة (إنجليزي)', 'مرات الطلب', 'الإيراد (ج.م)'],
          widths: [6, 30, 30, 16, 16],
          rows: a.addons.map((addon, index) => [
            index + 1,
            salesName(addon, 'ar'),
            addon.nameEn ?? '',
            addon.quantity,
            addon.revenue,
          ]),
        },
      ],
    },
    {
      name: 'الحالات والأنواع',
      tabColor: '4E6A7C',
      tables: [
        {
          title: 'الطلبات حسب الحالة',
          headers: ['الحالة', 'عدد الطلبات', 'النسبة %'],
          widths: [28, 16, 14],
          rows: ORDER_STATUSES.map((status) => [
            STATUS_LABELS[status],
            a.statusCounts[status],
            pct(a.statusCounts[status], a.totalOrders),
          ]),
        },
        {
          title: 'الطلبات حسب النوع',
          headers: ['النوع', 'عدد الطلبات', 'النسبة %'],
          widths: [28, 16, 14],
          rows: ORDER_TYPES.map((type) => [
            TYPE_LABELS[type],
            a.typeCounts[type],
            pct(a.typeCounts[type], a.totalOrders),
          ]),
        },
      ],
    },
    {
      name: 'ساعات الذروة',
      tabColor: '8A6B9A',
      tables: [
        {
          title: 'عدد الطلبات لكل ساعة في اليوم',
          headers: ['الساعة', 'عدد الطلبات', 'النسبة %', 'ملحوظة'],
          widths: [18, 16, 14, 20],
          rows: a.ordersByHour.map((count, hour) => [
            hourLabel(hour),
            count,
            pct(count, a.totalOrders),
            a.peakHour === hour ? 'ساعة الذروة' : '',
          ]),
        },
      ],
    },
    {
      name: 'العمولة والتحصيل',
      tabColor: 'A96F2A',
      tables: [
        {
          title: 'ازاي بيتحسب تحصيل Luqma خطوة بخطوة',
          headers: ['خطوة الحساب', 'القيمة'],
          widths: [52, 22],
          rows: [
            ['قيمة الأكل والأصناف — الطلبات غير الملغية (أساس العمولة) (ج.م)', c.itemsSubtotal ?? a.itemsRevenue],
            ['رسوم التوصيل — لا تدخل في العمولة أبدًا (ج.م)', c.deliveryFees ?? a.deliveryRevenue],
            ['إجمالي المبيعات شامل التوصيل (ج.م)', c.totalSales ?? a.totalRevenue],
            [`العمولة المستحقة قبل التحصيلات السابقة — الأصناف × ${c.commissionRate ?? '—'}% (ج.م)`, c.pendingCommission + c.collectedCommission],
            ['ناقص: عمولة الطلبات الملغية — مستبعدة (ج.م)', -c.cancelledCommission],
            ['ناقص: سبق تحصيله (ج.م)', -c.collectedCommission],
            ['المطلوب تحصيله لـ Luqma الآن', c.pendingCommission],
          ],
          totalLastRow: true,
        },
      ],
    },
    {
      name: 'تفاصيل الطلبات',
      tabColor: '7B1E28',
      tables: [
        {
          title: 'كل طلبات المطعم من الأحدث للأقدم',
          headers: [
            'التاريخ',
            'رقم الطلب',
            'النوع',
            'الحالة',
            'الأصناف',
            'عدد الأصناف',
            'قيمة الأصناف (ج.م)',
            'رسوم التوصيل (ج.م)',
            'الإجمالي (ج.م)',
            'العمولة (ج.م)',
            'حالة التحصيل',
          ],
          widths: [22, 16, 20, 16, 42, 12, 18, 18, 16, 16, 18],
          rows: sortedOrders.map((order) => [
            order.createdAt ? new Date(order.createdAt).toLocaleString('ar-EG') : '',
            searchDisplayId(order),
            TYPE_LABELS[order.orderType],
            STATUS_LABELS[order.status],
            order.lines.map((line) => `${orderLineName(line, 'ar')} ×${line.quantity}`).join('، '),
            orderItemsCount(order),
            order.subtotal ?? order.total,
            order.deliveryFee ?? 0,
            order.total,
            order.status === 'cancelled' ? 0 : (order.commissionAmount ?? 0),
            order.status === 'cancelled'
              ? 'مستبعدة (ملغي)'
              : order.isCommissionCollected
                ? 'تم تحصيلها'
                : 'معلّقة',
          ]),
        },
      ],
    },
  ];
}
