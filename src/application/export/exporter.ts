/**
 * Export engine: CSV, XLSX (styled workbook), and PDF from one ReportResult.
 * - CSV: UTF-8 with BOM for Excel compatibility.
 * - XLSX: Report sheet (title band, summary cards, frozen styled header, filters,
 *   colour-coded status cells, number/date formats, RTL view for Arabic), Summary sheet,
 *   and a Legend sheet for the colour codes.
 * - PDF: branded header, summary cards, zebra table with status colours, repeated header on
 *   each page, page numbers, landscape option, Arabic shaping and RTL ordering.
 */
import path from 'node:path';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import reshaper from 'arabic-reshaper';
import bidiFactory from 'bidi-js';
import { type ReportResult, type ReportColumn, type CellValue } from '../services/reports';
import { type ExportRequest } from '../../shared/schemas';
import { label } from './i18n-labels';

export interface ExportOutput {
  buffer: Buffer;
  mime: string;
  extension: 'csv' | 'xlsx' | 'pdf';
  fileName: string;
}

const ACCENT = '2563EB';
const INK = '111827';
const MUTED = '6B7280';
const ZEBRA = 'F5F7FA';

export interface ExportOptions {
  /** Directory holding DejaVu fonts (assets/fonts). */
  fontDir: string;
  generatedAt: Date;
  organization?: string;
}

/** Applies column selection, preserving the requested order. Unknown columns are ignored. */
export function selectColumns(result: ReportResult, requested?: string[]): ReportColumn[] {
  if (!requested || requested.length === 0) return result.columns;
  const byKey = new Map(result.columns.map((c) => [c.key, c]));
  const picked = requested.map((k) => byKey.get(k)).filter((c): c is ReportColumn => !!c);
  return picked.length ? picked : result.columns;
}

function displayValue(v: CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  return String(v);
}

export function toCsv(result: ReportResult, cols: ReportColumn[], locale: 'en' | 'ar'): Buffer {
  const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = cols.map((c) => esc(label(c.label, locale))).join(',');
  const body = result.rows.map((r) => cols.map((c) => esc(displayValue(r[c.key] ?? null))).join(','));
  return Buffer.from('\uFEFF' + [header, ...body].join('\r\n'), 'utf8');
}

function safeFileName(title: string, ext: string, stamp: Date): string {
  const base = title.replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-|-$/g, '') || 'report';
  return `${base}-${stamp.toISOString().slice(0, 10)}.${ext}`;
}

export async function toXlsx(result: ReportResult, req: ExportRequest, opts: ExportOptions): Promise<Buffer> {
  const cols = selectColumns(result, req.columns);
  const locale = req.locale;
  const rtl = req.rtl ?? locale === 'ar';
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Employee Management System';
  wb.created = opts.generatedAt;
  const title = req.title ?? label(result.title, locale);
  const ws = wb.addWorksheet((req.sheetName ?? label(result.title, locale)).slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 0, rightToLeft: rtl, showGridLines: false }],
    pageSetup: { orientation: req.landscape ? 'landscape' : 'portrait', paperSize: (req.paperSize === 'Letter' ? 1 : 9) as ExcelJS.PaperSize, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const width = Math.max(cols.length, 2);

  // Title band
  ws.mergeCells(1, 1, 1, width);
  const t = ws.getCell(1, 1);
  t.value = title;
  t.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${ACCENT}` } };
  t.alignment = { vertical: 'middle', horizontal: rtl ? 'right' : 'left', indent: 1 };
  ws.getRow(1).height = 30;
  ws.mergeCells(2, 1, 2, width);
  const sub = ws.getCell(2, 1);
  sub.value = `${result.subtitle}   •   ${label('Generated', locale)}: ${opts.generatedAt.toISOString().slice(0, 16).replace('T', ' ')}${opts.organization ? `   •   ${opts.organization}` : ''}`;
  sub.font = { italic: true, size: 9, color: { argb: `FF${MUTED}` } };
  sub.alignment = { horizontal: rtl ? 'right' : 'left', indent: 1 };

  let row = 4;
  if (req.includeSummary && result.summary.length) {
    for (const s of result.summary) {
      const l = ws.getCell(row, rtl ? width : 1);
      const v = ws.getCell(row, rtl ? width - 1 : 2);
      l.value = label(s.label, locale);
      l.font = { bold: true, color: { argb: `FF${MUTED}` } };
      v.value = s.value as ExcelJS.CellValue;
      v.font = { bold: true, size: 12, color: { argb: `FF${ACCENT}` } };
      row++;
    }
    row++;
  }

  // Header
  const headerRow = ws.getRow(row);
  cols.forEach((c, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = label(c.label, locale);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${INK}` } };
    cell.alignment = { vertical: 'middle', horizontal: rtl ? 'right' : 'left', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF9CA3AF' } } };
  });
  headerRow.height = 22;
  const headerIndex = row;
  ws.views = [{ state: 'frozen', ySplit: headerIndex, rightToLeft: rtl, showGridLines: false }];
  row++;

  // Body
  const palette = result.palette ?? {};
  result.rows.forEach((r, idx) => {
    const excelRow = ws.getRow(row);
    cols.forEach((c, i) => {
      const cell = excelRow.getCell(i + 1);
      const raw = r[c.key] ?? null;
      if (c.type === 'date' && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const [y, m, d] = raw.split('-').map(Number) as [number, number, number];
        cell.value = new Date(Date.UTC(y, m - 1, d));
        cell.numFmt = 'yyyy-mm-dd';
      } else if (c.type === 'number' && typeof raw === 'number') {
        cell.value = raw;
        cell.numFmt = Number.isInteger(raw) ? '0' : '0.0#';
      } else {
        cell.value = raw as ExcelJS.CellValue;
      }
      cell.alignment = { horizontal: c.type === 'number' || c.type === 'code' ? 'center' : rtl ? 'right' : 'left', vertical: 'middle' };
      if (c.type === 'code' && typeof raw === 'string' && palette[raw]) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${palette[raw]!.replace('#', '').toUpperCase()}` } };
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      } else if (idx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${ZEBRA}` } };
      }
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFE5E7EB' } } };
    });
    row++;
  });

  // Totals row for numeric columns
  const numeric = cols.filter((c) => c.type === 'number');
  if (numeric.length && result.rows.length) {
    const tr = ws.getRow(row);
    tr.getCell(1).value = label('Total', locale);
    tr.getCell(1).font = { bold: true };
    cols.forEach((c, i) => {
      if (c.type !== 'number') return;
      const total = result.rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0);
      const cell = tr.getCell(i + 1);
      cell.value = Math.round(total * 100) / 100;
      cell.font = { bold: true };
      cell.border = { top: { style: 'thin', color: { argb: `FF${INK}` } } };
    });
    row++;
  }

  ws.autoFilter = { from: { row: headerIndex, column: 1 }, to: { row: headerIndex, column: cols.length } };
  cols.forEach((c, i) => {
    const max = Math.max(
      label(c.label, locale).length,
      ...result.rows.slice(0, 500).map((r) => displayValue(r[c.key] ?? null).length),
    );
    ws.getColumn(i + 1).width = Math.min(Math.max(10, max + 4), 48);
  });

  // Summary sheet
  const sum = wb.addWorksheet(label('Summary', locale));
  sum.views = [{ rightToLeft: rtl, showGridLines: false }];
  sum.getCell('A1').value = label('Summary', locale);
  sum.getCell('A1').font = { bold: true, size: 13, color: { argb: `FF${ACCENT}` } };
  sum.getRow(3).values = [label('Metric', locale), label('Value', locale)];
  sum.getRow(3).font = { bold: true };
  result.summary.forEach((s, i) => {
    sum.getRow(4 + i).values = [label(s.label, locale), s.value as ExcelJS.CellValue];
  });
  sum.getColumn(1).width = 34;
  sum.getColumn(2).width = 18;

  // Legend sheet for colour codes
  const codes = Object.entries(palette).filter(([k]) => k !== '');
  if (codes.length) {
    const lg = wb.addWorksheet(label('Legend', locale));
    lg.views = [{ rightToLeft: rtl, showGridLines: false }];
    lg.getRow(1).values = [label('Code', locale), label('Colour', locale)];
    lg.getRow(1).font = { bold: true };
    codes.forEach(([code, color], i) => {
      const r = lg.getRow(2 + i);
      r.getCell(1).value = code;
      r.getCell(2).value = color;
      r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${color.replace('#', '').toUpperCase()}` } };
      r.getCell(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    });
    lg.getColumn(1).width = 12;
    lg.getColumn(2).width = 12;
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

// ---------- PDF ----------

const bidi = bidiFactory();
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** Shapes Arabic letters and applies bidi reordering so the visual order is correct in PDF. */
export function shapeForPdf(text: string): string {
  if (!text || !ARABIC_RE.test(text)) return text;
  const shaped = reshaper.convertArabic(text);
  const levels = bidi.getEmbeddingLevels(shaped, 'rtl');
  return bidi.getReorderedString(shaped, levels);
}

export async function toPdf(result: ReportResult, req: ExportRequest, opts: ExportOptions): Promise<Buffer> {
  const cols = selectColumns(result, req.columns);
  const locale = req.locale;
  const rtl = req.rtl ?? locale === 'ar';
  const landscape = req.landscape;
  const regular = path.join(opts.fontDir, 'DejaVuSans.ttf');
  const bold = path.join(opts.fontDir, 'DejaVuSans-Bold.ttf');
  if (!fs.existsSync(regular)) throw new Error(`PDF font missing: ${regular}`);

  const doc = new PDFDocument({ size: req.paperSize === 'Letter' ? 'LETTER' : 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 36, bufferPages: true, info: { Title: req.title ?? result.title, Author: 'Employee Management System', Creator: 'Employee Management System' } });
  doc.registerFont('body', regular);
  doc.registerFont('bold', bold);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const m = 36;
  const contentW = pageW - m * 2;
  const align = (): 'left' | 'right' => (rtl ? 'right' : 'left');
  const txt = (s: string) => shapeForPdf(s);
  const title = req.title ?? label(result.title, locale);

  // Header band
  doc.rect(0, 0, pageW, 64).fill(`#${ACCENT}`);
  doc.fillColor('#FFFFFF').font('bold').fontSize(16).text(txt(title), m, 20, { width: contentW, align: align() });
  doc.font('body').fontSize(9).fillColor('#DBEAFE').text(txt(`${result.subtitle}   •   ${label('Generated', locale)}: ${opts.generatedAt.toISOString().slice(0, 16).replace('T', ' ')}${opts.organization ? `   •   ${opts.organization}` : ''}`), m, 44, { width: contentW, align: align() });
  doc.y = 80;

  // Summary cards
  if (req.includeSummary && result.summary.length) {
    const perRow = Math.min(4, result.summary.length);
    const gap = 10;
    const cardW = (contentW - gap * (perRow - 1)) / perRow;
    const cardH = 46;
    result.summary.forEach((s, i) => {
      const col = i % perRow;
      if (i > 0 && col === 0) doc.y += cardH + gap;
      const x = rtl ? pageW - m - (col + 1) * cardW - col * gap : m + col * (cardW + gap);
      const y = doc.y;
      doc.roundedRect(x, y, cardW, cardH, 6).lineWidth(0.8).strokeColor('#E5E7EB').fillAndStroke('#FFFFFF', '#E5E7EB');
      doc.fillColor(`#${MUTED}`).font('body').fontSize(8).text(txt(label(s.label, locale)), x + 10, y + 8, { width: cardW - 20, align: align() });
      doc.fillColor(`#${ACCENT}`).font('bold').fontSize(14).text(txt(displayValue(s.value)), x + 10, y + 20, { width: cardW - 20, align: align() });
    });
    doc.y = doc.y + cardH + 16;
  }

  // Column widths proportional to content
  const sample = result.rows.slice(0, 300);
  const weights = cols.map((c) => Math.min(28, Math.max(label(c.label, locale).length, ...sample.map((r) => displayValue(r[c.key] ?? null).length), 6)));
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * contentW);
  const orderIdx = cols.map((_, i) => i);
  if (rtl) orderIdx.reverse();

  const headerH = 20;
  const rowH = 17;
  const drawHeader = () => {
    let x = m;
    const y = doc.y;
    doc.rect(m, y, contentW, headerH).fill(`#${INK}`);
    for (const i of orderIdx) {
      const w = widths[i]!;
      doc.fillColor('#FFFFFF').font('bold').fontSize(8).text(txt(label(cols[i]!.label, locale)), x + 4, y + 6, { width: w - 8, align: rtl ? 'right' : 'left', lineBreak: false, ellipsis: true });
      x += w;
    }
    doc.y = y + headerH;
  };

  const ensureSpace = (h: number) => {
    if (doc.y + h > pageH - 50) {
      doc.addPage();
      doc.y = m;
      drawHeader();
    }
  };

  drawHeader();
  const palette = result.palette ?? {};
  result.rows.forEach((r, idx) => {
    ensureSpace(rowH);
    const y = doc.y;
    if (idx % 2 === 1) doc.rect(m, y, contentW, rowH).fill(`#${ZEBRA}`);
    let x = m;
    for (const i of orderIdx) {
      const c = cols[i]!;
      const w = widths[i]!;
      const val = displayValue(r[c.key] ?? null);
      const colour = c.type === 'code' && palette[val];
      if (colour) {
        doc.roundedRect(x + 2, y + 2, w - 4, rowH - 4, 3).fill(palette[val]!);
        doc.fillColor('#FFFFFF').font('bold');
      } else {
        doc.fillColor(`#${INK}`).font('body');
      }
      doc.fontSize(8).text(txt(val), x + 4, y + 5, { width: w - 8, align: c.type === 'number' || c.type === 'code' ? 'center' : rtl ? 'right' : 'left', lineBreak: false, ellipsis: true });
      x += w;
    }
    doc.y = y + rowH;
  });

  // Footer with page numbers
  const range = doc.bufferedPageRange();
  for (let p = range.start; p < range.start + range.count; p++) {
    doc.switchToPage(p);
    doc.fillColor(`#${MUTED}`).font('body').fontSize(8);
    const footer = txt(`${label('Page', locale)} ${p - range.start + 1} ${label('of', locale)} ${range.count}`);
    doc.text(footer, m, pageH - 28, { width: contentW, align: 'center', lineBreak: false });
  }

  doc.end();
  return done;
}

export async function exportReport(result: ReportResult, req: ExportRequest, opts: ExportOptions): Promise<ExportOutput> {
  const title = req.title ?? result.title;
  if (req.format === 'csv') {
    const cols = selectColumns(result, req.columns);
    return { buffer: toCsv(result, cols, req.locale), mime: 'text/csv', extension: 'csv', fileName: safeFileName(title, 'csv', opts.generatedAt) };
  }
  if (req.format === 'xlsx') {
    return {
      buffer: await toXlsx(result, req, opts),
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extension: 'xlsx',
      fileName: safeFileName(title, 'xlsx', opts.generatedAt),
    };
  }
  return { buffer: await toPdf(result, req, opts), mime: 'application/pdf', extension: 'pdf', fileName: safeFileName(title, 'pdf', opts.generatedAt) };
}
