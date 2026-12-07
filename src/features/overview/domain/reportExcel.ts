import ExcelJS from 'exceljs';
import type { ReportSheet, ReportTable, RestaurantReportInput } from './report';
import { buildReportSheets } from './report';

const COLORS = {
  primary: 'FF7B1E28',
  primaryDark: 'FF53131B',
  accent: 'FFC89F6A',
  accentSoft: 'FFF3E7D5',
  light: 'FFFBF7EF',
  white: 'FFFFFFFF',
  text: 'FF2B2B2B',
  muted: 'FF5A4A44',
  border: 'FFEADBC8',
  danger: 'FFA23A3A',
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

function numberFormatFor(header: string): string | undefined {
  if (header.includes('(ج.م)')) return '#,##0.00';
  if (header.includes('%')) return '#,##0.0"%"';
  return '#,##0';
}

function renderSheet(
  workbook: ExcelJS.Workbook,
  sheet: ReportSheet,
  input: RestaurantReportInput,
): void {
  const ws = workbook.addWorksheet(sheet.name, {
    properties: { tabColor: { argb: `FF${sheet.tabColor}` } },
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 3 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, paperSize: 9 },
  });

  const maxColumns = Math.max(...sheet.tables.map((table) => table.headers.length), 2);

  // Column widths: the widest request per column across the sheet's tables.
  for (let col = 1; col <= maxColumns; col += 1) {
    const width = Math.max(
      14,
      ...sheet.tables.map((table) => table.widths[col - 1] ?? 14),
    );
    ws.getColumn(col).width = width;
  }

  // Report title band.
  ws.mergeCells(1, 1, 1, maxColumns);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `تقرير مطعم ${input.storeNameAr} — منصة Luqma`;
  titleCell.font = { name: 'Calibri', size: 17, bold: true, color: { argb: COLORS.white } };
  titleCell.fill = solid(COLORS.primary);
  titleCell.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(1).height = 34;

  ws.mergeCells(2, 1, 2, maxColumns);
  const subtitleCell = ws.getCell(2, 1);
  subtitleCell.value = `${sheet.name} • تم إنشاء التقرير في ${input.generatedAt.toLocaleString('ar-EG')} • لوحة تحكم صاحب المطعم`;
  subtitleCell.font = { name: 'Calibri', size: 10, color: { argb: COLORS.muted } };
  subtitleCell.fill = solid(COLORS.accentSoft);
  subtitleCell.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(2).height = 20;

  let row = 4;
  for (const table of sheet.tables) {
    row = renderTable(ws, table, row, maxColumns, sheet.name);
    row += 2; // blank separator between tables
  }
}

function renderTable(
  ws: ExcelJS.Worksheet,
  table: ReportTable,
  startRow: number,
  maxColumns: number,
  sheetName: string,
): number {
  let row = startRow;

  // Table title.
  ws.mergeCells(row, 1, row, maxColumns);
  const titleCell = ws.getCell(row, 1);
  titleCell.value = table.title;
  titleCell.font = { name: 'Calibri', size: 12.5, bold: true, color: { argb: COLORS.primary } };
  titleCell.fill = solid(COLORS.accentSoft);
  titleCell.alignment = { vertical: 'middle', horizontal: 'right' };
  ws.getRow(row).height = 24;
  row += 1;

  // Header row.
  const headerRow = row;
  table.headers.forEach((header, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = header;
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.white } };
    cell.fill = solid(COLORS.primary);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
  });
  ws.getRow(row).height = 30;
  row += 1;

  // Data rows.
  table.rows.forEach((cells, rowIndex) => {
    const isTotal = table.totalLastRow === true && rowIndex === table.rows.length - 1;
    cells.forEach((value, colIndex) => {
      const cell = ws.getCell(row, colIndex + 1);
      cell.value = value;
      cell.border = thinBorder;
      cell.alignment = {
        vertical: 'middle',
        horizontal: typeof value === 'number' ? 'center' : 'right',
        wrapText: true,
      };
      if (isTotal) {
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: COLORS.white } };
        cell.fill = solid(COLORS.primaryDark);
      } else {
        cell.font = { name: 'Calibri', size: 10.5, color: { argb: COLORS.text } };
        cell.fill = solid(rowIndex % 2 === 0 ? COLORS.white : COLORS.light);
        if (typeof value === 'number') {
          cell.numFmt = numberFormatFor(table.headers[colIndex] ?? '') ?? '#,##0';
        }
      }
    });
    ws.getRow(row).height = 19;
    row += 1;
  });

  if (sheetName === 'تفاصيل الطلبات') {
    ws.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: headerRow, column: table.headers.length },
    };
  }

  return row;
}

/**
 * Builds the professional multi-sheet Excel report (formatted tables,
 * Luqma colors, frozen headers, filters) and downloads it as `.xlsx`.
 * ExcelJS is imported statically here but this module is lazy-loaded from
 * the Overview export button, so it never weighs down the first paint.
 */
export async function downloadRestaurantExcel(
  input: RestaurantReportInput,
  filename: string,
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Luqma Owner Dashboard';
  workbook.company = 'Luqma';
  workbook.created = input.generatedAt;
  workbook.modified = input.generatedAt;

  for (const sheet of buildReportSheets(input)) {
    renderSheet(workbook, sheet, input);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
