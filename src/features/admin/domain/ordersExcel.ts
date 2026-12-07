import ExcelJS from 'exceljs';
import type { PlatformOrder } from './admin';

/**
 * Platform orders workbook for the Super Admin — the currently filtered
 * orders list (store rail + status + search) with full money breakdown:
 * subtotal, delivery, table service, offer discount, platform commission
 * and total. Same visual identity as the commission report (burgundy
 * bands, RTL, frozen headers). Lazy-loaded from the orders screen.
 */

const COLORS = {
  primary: 'FF7B1E28',
  primaryDark: 'FF53131B',
  accentSoft: 'FFF3E7D5',
  light: 'FFFBF7EF',
  white: 'FFFFFFFF',
  text: 'FF2B2B2B',
  muted: 'FF5A4A44',
  border: 'FFEADBC8',
};

const thinBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: COLORS.border } },
  left: { style: 'thin', color: { argb: COLORS.border } },
  bottom: { style: 'thin', color: { argb: COLORS.border } },
  right: { style: 'thin', color: { argb: COLORS.border } },
};

function solid(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

const STATUS_AR: Record<PlatformOrder['status'], string> = {
  pending: 'جديد',
  confirmed: 'مؤكد',
  preparing: 'بيتجهز',
  ready: 'جاهز',
  on_the_way: 'في الطريق',
  delivered: 'اتسلّم',
  cancelled: 'ملغي',
};

const TYPE_AR: Record<PlatformOrder['orderType'], string> = {
  delivery: 'توصيل',
  pickup: 'استلام',
  dine_in: 'صالة (ترابيزة)',
};

function money(value: number | null): number | string {
  return value === null ? '—' : Math.round(value * 100) / 100;
}

export async function downloadOrdersExcel(input: {
  orders: readonly PlatformOrder[];
  generatedAt: Date;
}): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Luqma Super Admin';
  workbook.company = 'Luqma';
  workbook.created = input.generatedAt;
  workbook.modified = input.generatedAt;

  const ws = workbook.addWorksheet('طلبات المنصة', {
    properties: { tabColor: { argb: 'FF7B1E28' } },
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 3 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, paperSize: 9 },
  });

  ws.mergeCells(1, 1, 1, 14);
  const title = ws.getCell(1, 1);
  title.value = 'تقرير طلبات منصة Luqma — سوبر أدمن';
  title.font = { name: 'Calibri', size: 16, bold: true, color: { argb: COLORS.white } };
  title.fill = solid(COLORS.primary);
  title.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(1).height = 32;

  ws.mergeCells(2, 1, 2, 14);
  const subtitle = ws.getCell(2, 1);
  subtitle.value = `عدد الطلبات: ${input.orders.length} • تم إنشاء التقرير في ${input.generatedAt.toLocaleString('ar-EG')}`;
  subtitle.font = { name: 'Calibri', size: 10, color: { argb: COLORS.muted } };
  subtitle.fill = solid(COLORS.accentSoft);
  subtitle.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(2).height = 20;

  const headers = [
    'التاريخ',
    'رقم الطلب',
    'المطعم',
    'العميل',
    'التليفون',
    'النوع',
    'الحالة',
    'عدد الأصناف',
    'المجموع الفرعي (ج.م)',
    'التوصيل (ج.م)',
    'خدمة الترابيزات (ج.م)',
    'خصم العرض (ج.م)',
    'عمولة المنصة (ج.م)',
    'الإجمالي (ج.م)',
  ];
  const widths = [18, 14, 20, 18, 15, 13, 11, 11, 16, 13, 17, 14, 16, 14];
  const moneyCols = new Set([8, 9, 10, 11, 12, 13]);

  let row = 4;
  headers.forEach((header, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = header;
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
    cell.fill = solid(COLORS.primary);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
    ws.getColumn(index + 1).width = widths[index];
  });
  ws.getRow(row).height = 30;
  const headerRow = row;
  row += 1;

  const sorted = [...input.orders].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  sorted.forEach((order, rowIndex) => {
    const cells: (string | number | Date)[] = [
      order.createdAt ? new Date(order.createdAt) : '—',
      order.id.slice(0, 8),
      order.storeNameAr || order.storeNameEn || order.storeId || '—',
      order.customerName ?? '—',
      order.customerPhone ?? '—',
      TYPE_AR[order.orderType],
      STATUS_AR[order.status],
      order.itemsCount,
      money(order.subtotal),
      money(order.deliveryFee),
      money(order.serviceFee),
      money(order.discount),
      money(order.commissionAmount),
      Math.round(order.total * 100) / 100,
    ];
    cells.forEach((value, colIndex) => {
      const cell = ws.getCell(row, colIndex + 1);
      cell.value = value;
      cell.border = thinBorder;
      cell.alignment = {
        vertical: 'middle',
        horizontal: typeof value === 'number' || value instanceof Date ? 'center' : 'right',
        wrapText: true,
      };
      cell.font = { name: 'Calibri', size: 10.5, color: { argb: COLORS.text } };
      cell.fill = solid(rowIndex % 2 === 0 ? COLORS.white : COLORS.light);
      if (typeof value === 'number') {
        cell.numFmt = moneyCols.has(colIndex) ? '#,##0.00' : '#,##0';
      }
      if (value instanceof Date) cell.numFmt = 'yyyy-mm-dd hh:mm';
    });
    ws.getRow(row).height = 19;
    row += 1;
  });

  // Totals row
  const sum = (pick: (o: PlatformOrder) => number | null) =>
    Math.round(sorted.reduce((acc, o) => acc + (pick(o) ?? 0), 0) * 100) / 100;
  const totals: (string | number)[] = [
    'الإجمالي',
    '',
    '',
    '',
    '',
    '',
    '',
    sorted.reduce((acc, o) => acc + o.itemsCount, 0),
    sum((o) => o.subtotal),
    sum((o) => o.deliveryFee),
    sum((o) => o.serviceFee),
    sum((o) => o.discount),
    sum((o) => o.commissionAmount),
    sum((o) => o.total),
  ];
  totals.forEach((value, colIndex) => {
    const cell = ws.getCell(row, colIndex + 1);
    cell.value = value;
    cell.border = thinBorder;
    cell.alignment = { vertical: 'middle', horizontal: typeof value === 'number' ? 'center' : 'right' };
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: COLORS.white } };
    cell.fill = solid(COLORS.primaryDark);
    if (typeof value === 'number') cell.numFmt = moneyCols.has(colIndex) ? '#,##0.00' : '#,##0';
  });
  ws.getRow(row).height = 21;

  if (sorted.length > 0) {
    ws.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: headerRow, column: headers.length },
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const dateStamp = input.generatedAt.toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `luqma-platform-orders-${dateStamp}.xlsx`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
