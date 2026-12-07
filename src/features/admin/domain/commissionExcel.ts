import ExcelJS from 'exceljs';
import type { CommissionCollection, CommissionStoreSummary } from './admin';

/**
 * تحصيل Luqma — platform commission workbook for the Super Admin:
 * platform totals, the per-restaurant ledger (what is owed, what was
 * collected, when), and the full collection history with dates. Same
 * visual identity as the Owner report (burgundy bands, RTL, frozen
 * headers). Lazy-loaded from the commissions screen.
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

export interface CommissionReportInput {
  summaries: readonly CommissionStoreSummary[];
  collections: readonly CommissionCollection[];
  rate: number | null;
  generatedAt: Date;
}

function storeLabel(
  row: { storeNameAr: string | null; storeNameEn: string | null; storeId?: string | null },
): string {
  return row.storeNameAr || row.storeNameEn || row.storeId || '—';
}

function sheetBase(workbook: ExcelJS.Workbook, name: string, tabColor: string, generatedAt: Date) {
  const ws = workbook.addWorksheet(name, {
    properties: { tabColor: { argb: `FF${tabColor}` } },
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 3 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, paperSize: 9 },
  });
  ws.mergeCells(1, 1, 1, 8);
  const title = ws.getCell(1, 1);
  title.value = 'تقرير تحصيل عمولات منصة Luqma — سوبر أدمن';
  title.font = { name: 'Calibri', size: 16, bold: true, color: { argb: COLORS.white } };
  title.fill = solid(COLORS.primary);
  title.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(1).height = 32;

  ws.mergeCells(2, 1, 2, 8);
  const subtitle = ws.getCell(2, 1);
  subtitle.value = `${name} • تم إنشاء التقرير في ${generatedAt.toLocaleString('ar-EG')}`;
  subtitle.font = { name: 'Calibri', size: 10, color: { argb: COLORS.muted } };
  subtitle.fill = solid(COLORS.accentSoft);
  subtitle.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(2).height = 20;
  return ws;
}

function renderTable(
  ws: ExcelJS.Worksheet,
  startRow: number,
  headers: string[],
  rows: (string | number | Date | null)[][],
  widths: number[],
  options: { totalLastRow?: boolean; moneyColumns?: number[] } = {},
): number {
  let row = startRow;
  headers.forEach((header, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = header;
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
    cell.fill = solid(COLORS.primary);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
    ws.getColumn(index + 1).width = Math.max(ws.getColumn(index + 1).width ?? 0, widths[index] ?? 16);
  });
  ws.getRow(row).height = 30;
  const headerRow = row;
  row += 1;

  rows.forEach((cells, rowIndex) => {
    const isTotal = options.totalLastRow === true && rowIndex === rows.length - 1;
    cells.forEach((value, colIndex) => {
      const cell = ws.getCell(row, colIndex + 1);
      cell.value = value;
      cell.border = thinBorder;
      cell.alignment = {
        vertical: 'middle',
        horizontal: typeof value === 'number' || value instanceof Date ? 'center' : 'right',
        wrapText: true,
      };
      if (isTotal) {
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: COLORS.white } };
        cell.fill = solid(COLORS.primaryDark);
      } else {
        cell.font = { name: 'Calibri', size: 10.5, color: { argb: COLORS.text } };
        cell.fill = solid(rowIndex % 2 === 0 ? COLORS.white : COLORS.light);
      }
      if (typeof value === 'number') {
        cell.numFmt = (options.moneyColumns ?? []).includes(colIndex) ? '#,##0.00' : '#,##0';
      }
      if (value instanceof Date) {
        cell.numFmt = 'yyyy-mm-dd hh:mm';
      }
    });
    ws.getRow(row).height = 19;
    row += 1;
  });

  if (rows.length > 0) {
    ws.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: headerRow, column: headers.length },
    };
  }
  return row;
}

export async function downloadCommissionExcel(input: CommissionReportInput): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Luqma Super Admin';
  workbook.company = 'Luqma';
  workbook.created = input.generatedAt;
  workbook.modified = input.generatedAt;

  const pendingTotal = input.summaries.reduce((sum, row) => sum + row.pendingCommission, 0);
  const collectedTotal = input.summaries.reduce((sum, row) => sum + row.totalCollectedCommission, 0);
  const owingStores = input.summaries.filter((row) => row.pendingCommission > 0);

  /* ---------- Sheet 1: platform totals ---------- */
  const overview = sheetBase(workbook, 'ملخص المنصة', '7B1E28', input.generatedAt);
  renderTable(
    overview,
    4,
    ['البند', 'القيمة'],
    [
      ['نسبة العمولة الحالية', input.rate === null ? '—' : `${input.rate}%`],
      ['إجمالي العمولات المعلّقة (ج.م)', Math.round(pendingTotal * 100) / 100],
      ['إجمالي المحصّل حتى الآن (ج.م)', Math.round(collectedTotal * 100) / 100],
      ['مطاعم عليها مستحقات', owingStores.length],
      ['إجمالي المطاعم في الملخص', input.summaries.length],
      ['عدد مرات التحصيل المسجلة', input.collections.length],
    ],
    [38, 26],
    { moneyColumns: [1] },
  );

  /* ---------- Sheet 2: per-restaurant ledger ---------- */
  const perStore = sheetBase(workbook, 'حالة المطاعم', 'C89F6A', input.generatedAt);
  const sorted = [...input.summaries].sort(
    (a, b) => b.pendingCommission - a.pendingCommission || b.totalCollectedCommission - a.totalCollectedCommission,
  );
  renderTable(
    perStore,
    4,
    [
      'المطعم',
      'عمولة معلّقة (ج.م)',
      'طلبات معلّقة',
      'محصّل حتى الآن (ج.م)',
      'مرات التحصيل',
      'آخر تحصيل',
      'الحالة',
    ],
    [
      ...sorted.map((row) => [
        storeLabel(row),
        Math.round(row.pendingCommission * 100) / 100,
        row.pendingOrdersCount,
        Math.round(row.totalCollectedCommission * 100) / 100,
        row.collectionsCount,
        row.lastCollectedAt ? new Date(row.lastCollectedAt) : '—',
        row.pendingCommission > 0 ? 'عليه مستحقات' : 'محصّل بالكامل',
      ]),
      [
        'الإجمالي',
        Math.round(pendingTotal * 100) / 100,
        sorted.reduce((sum, row) => sum + row.pendingOrdersCount, 0),
        Math.round(collectedTotal * 100) / 100,
        sorted.reduce((sum, row) => sum + row.collectionsCount, 0),
        '',
        '',
      ],
    ],
    [30, 20, 15, 22, 15, 20, 18],
    { totalLastRow: true, moneyColumns: [1, 3] },
  );

  /* ---------- Sheet 3: collection history ---------- */
  const history = sheetBase(workbook, 'سجل التحصيلات', '3F7D5A', input.generatedAt);
  const sortedHistory = [...input.collections].sort((a, b) =>
    (b.collectedAt ?? '').localeCompare(a.collectedAt ?? ''),
  );
  renderTable(
    history,
    4,
    ['تاريخ التحصيل', 'المطعم', 'المبلغ المحصّل (ج.م)', 'طلبات مغطاة', 'ملحوظات'],
    sortedHistory.map((entry) => [
      entry.collectedAt ? new Date(entry.collectedAt) : '—',
      storeLabel(entry),
      entry.amount === null ? '—' : Math.round(entry.amount * 100) / 100,
      entry.ordersCount === null ? '—' : entry.ordersCount,
      entry.notes ?? '—',
    ]),
    [22, 30, 22, 15, 40],
    { moneyColumns: [2] },
  );

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const dateStamp = input.generatedAt.toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `luqma-commission-report-${dateStamp}.xlsx`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface SingleStoreCommissionInput {
  summary: CommissionStoreSummary;
  collections: readonly CommissionCollection[];
  rate: number | null;
  storeName: string;
  generatedAt: Date;
}

/**
 * One workbook for ONE store: everything the platform knows about what
 * this restaurant owes and what it already paid, plus its own full
 * collection history. Requested by the Super Admin per-store cards.
 */
export async function downloadSingleStoreCommissionExcel(input: SingleStoreCommissionInput): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Luqma Super Admin';
  workbook.company = 'Luqma';
  workbook.created = input.generatedAt;
  workbook.modified = input.generatedAt;

  const { summary, storeName } = input;
  const storeHistory = [...input.collections]
    .filter((entry) => entry.storeId === summary.storeId)
    .sort((a, b) => (b.collectedAt ?? '').localeCompare(a.collectedAt ?? ''));

  const details = sheetBase(workbook, 'تفاصيل المطعم', '7B1E28', input.generatedAt);
  renderTable(
    details,
    4,
    ['البند', 'القيمة'],
    [
      ['المطعم', storeName],
      ['معرّف المطعم', summary.storeId],
      ['نسبة العمولة الحالية', input.rate === null ? '—' : `${input.rate}%`],
      ['عمولة معلّقة (ج.م)', Math.round(summary.pendingCommission * 100) / 100],
      ['طلبات معلّقة لم تُحصَّل', summary.pendingOrdersCount],
      ['محصّل حتى الآن (ج.م)', Math.round(summary.totalCollectedCommission * 100) / 100],
      ['مرات التحصيل', summary.collectionsCount],
      ['آخر تحصيل', summary.lastCollectedAt ? new Date(summary.lastCollectedAt) : '—'],
      ['الحالة', summary.pendingCommission > 0 ? 'عليه مستحقات' : 'محصّل بالكامل'],
    ],
    [38, 42],
    { moneyColumns: [1] },
  );

  const history = sheetBase(workbook, 'سجل تحصيلات المطعم', '3F7D5A', input.generatedAt);
  renderTable(
    history,
    4,
    ['تاريخ التحصيل', 'المبلغ المحصّل (ج.م)', 'طلبات مغطاة', 'ملحوظات'],
    storeHistory.map((entry) => [
      entry.collectedAt ? new Date(entry.collectedAt) : '—',
      entry.amount === null ? '—' : Math.round(entry.amount * 100) / 100,
      entry.ordersCount === null ? '—' : entry.ordersCount,
      entry.notes ?? '—',
    ]),
    [24, 24, 16, 44],
    { moneyColumns: [1] },
  );

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const dateStamp = input.generatedAt.toISOString().slice(0, 10);
  const safeName = storeName.replace(/[\\/:*?"<>|]/g, '-').trim() || summary.storeId;
  anchor.href = url;
  anchor.download = `luqma-commission-${safeName}-${dateStamp}.xlsx`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
