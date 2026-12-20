import "server-only";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { db } from "../db/client";
import { listMembers } from "../db/members";
import { listRoles, roleNameMap } from "../db/roles";
import { listMeetings } from "../db/meetings";
import { listAssignments, listSchedules } from "../db/assignments";
import { getSettings } from "../db/settings";
import { formatDateDa, formatShortDa, todayISO, weekdayOf, WEEKDAYS_DA } from "../dates";

export interface ExportTable {
  title: string;
  period: string;
  columns: string[];
  roleColors: string[];
  rows: string[][];
}

/** Rows that every export format (and Google Sheets) is built from. */
export async function exportTable(start: string, end: string, opts: { onlyPublished?: boolean } = {}): Promise<ExportTable> {
  const sql = db();
  const [roles, names, members, settings] = await Promise.all([listRoles(sql), roleNameMap(sql), listMembers(sql, { includeDeleted: true }), getSettings(sql)]);
  let meetings = await listMeetings(sql, start, end, roles);
  if (opts.onlyPublished) {
    const published = new Set((await listSchedules(sql, { start, end })).filter((s) => s.status === "published").map((s) => s.id));
    meetings = meetings.filter((m) => m.scheduleId && published.has(m.scheduleId));
  }
  const assignments = await listAssignments(sql, start, end);
  const memberName = new Map(members.map((m) => [m.id, m.name]));

  const used = new Set<string>();
  for (const m of meetings) for (const r of m.requirements) used.add(r.roleId);
  const meetingIds = new Set(meetings.map((m) => m.id));
  for (const a of assignments) if (a.memberId && meetingIds.has(a.meetingId)) used.add(a.roleId);
  const columnsRoles = [
    ...roles.filter((r) => used.has(r.id)).map((r) => ({ id: r.id, name: r.name, color: r.color })),
    ...[...used].filter((id) => !roles.some((r) => r.id === id)).map((id) => ({ id, name: names.get(id)?.name ?? "Slettet rolle", color: names.get(id)?.color ?? "#9CA3AF" })),
  ];

  const includeTime = settings.export.includeTime;
  const columns = ["Dato", "Ugedag", ...(includeTime ? ["Tid"] : []), ...columnsRoles.map((r) => r.name)];
  const rows = meetings.map((m) => {
    const cells = [formatShortDa(m.date), WEEKDAYS_DA[weekdayOf(m.date)] + (m.title ? ` – ${m.title}` : ""), ...(includeTime ? [m.startTime] : [])];
    for (const r of columnsRoles) {
      const people = assignments
        .filter((a) => a.meetingId === m.id && a.roleId === r.id && a.memberId)
        .sort((a, b) => a.slot - b.slot)
        .map((a) => memberName.get(a.memberId!) ?? "Ukendt");
      cells.push(people.join(", "));
    }
    return cells;
  });
  return {
    title: settings.export.title || "AV-skema",
    period: `${formatDateDa(start)} – ${formatDateDa(end)}`,
    columns,
    roleColors: columnsRoles.map((r) => r.color),
    rows,
  };
}

export function toCsv(t: ExportTable, sep: ";" | ","): string {
  const esc = (v: string) => (/[";,\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // BOM so Excel opens UTF-8 (æøå) correctly
  return "\uFEFF" + [t.columns, ...t.rows].map((r) => r.map(esc).join(sep)).join("\r\n") + "\r\n";
}

export async function toXlsx(t: ExportTable): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AV Schedule";
  wb.created = new Date();
  const ws = wb.addWorksheet("Skema", { views: [{ state: "frozen", ySplit: 3 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.mergeCells(1, 1, 1, t.columns.length);
  ws.getCell(1, 1).value = t.title;
  ws.getCell(1, 1).font = { size: 16, bold: true, color: { argb: "FF5B21B6" } };
  ws.mergeCells(2, 1, 2, t.columns.length);
  ws.getCell(2, 1).value = t.period;
  ws.getCell(2, 1).font = { size: 11, color: { argb: "FF6B7280" } };
  const header = ws.getRow(3);
  t.columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7C3AED" } };
    cell.alignment = { vertical: "middle" };
  });
  header.height = 22;
  t.rows.forEach((r, idx) => {
    const row = ws.addRow(r);
    row.eachCell((cell) => {
      cell.alignment = { vertical: "middle", wrapText: true };
      cell.border = { bottom: { style: "thin", color: { argb: "FFE9D5FF" } } };
      if (idx % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3E8FF" } };
    });
  });
  t.columns.forEach((c, i) => {
    const longest = Math.max(c.length, ...t.rows.map((r) => (r[i] ?? "").length));
    ws.getColumn(i + 1).width = Math.min(40, Math.max(10, longest + 2));
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Replace characters WinAnsi (standard PDF fonts) cannot encode. */
function safe(text: string): string {
  return text
    .replace(/[–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = safe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(t + "…", size) > width) t = t.slice(0, -1);
  return t + "…";
}

function wrap(font: PDFFont, text: string, size: number, width: number, maxLines = 3): string[] {
  const words = safe(text).split(/(?<=,)\s+|\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width) cur = next;
    else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = fit(font, kept[maxLines - 1] + " " + lines.slice(maxLines).join(" "), size, width);
    return kept;
  }
  return lines.map((l) => fit(font, l, size, width));
}

const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

export async function toPdf(t: ExportTable, orientation: "landscape" | "portrait"): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(safe(t.title));
  pdf.setCreator("AV Schedule");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [W, H] = orientation === "landscape" ? [841.89, 595.28] : [595.28, 841.89];
  const margin = 36;
  const tableW = W - margin * 2;
  const fixedCols = t.columns.indexOf("Tid") >= 0 ? 3 : 2;
  const fixedWidths = [62, 96, 36].slice(0, fixedCols);
  const roleCount = t.columns.length - fixedCols;
  const remaining = tableW - fixedWidths.reduce((a, b) => a + b, 0);
  const roleW = roleCount ? remaining / roleCount : 0;
  const widths = [...fixedWidths, ...Array(roleCount).fill(roleW)];
  const size = roleCount > 6 ? 7.5 : 9;
  const lineH = size * 1.3;
  const purple = hex("#7C3AED");
  const lavender = hex("#F3E8FF");
  const text = hex("#1F2937");
  const muted = hex("#6B7280");

  let page = pdf.addPage([W, H]);
  let y = H - margin;
  let pageNo = 1;

  const drawHeader = (first: boolean) => {
    if (first) {
      page.drawText(safe(t.title), { x: margin, y: y - 16, size: 18, font: bold, color: hex("#5B21B6") });
      page.drawText(safe(t.period), { x: margin, y: y - 32, size: 10, font, color: muted });
      y -= 48;
    }
    const hh = 20;
    page.drawRectangle({ x: margin, y: y - hh, width: tableW, height: hh, color: purple });
    let x = margin;
    t.columns.forEach((c, i) => {
      page.drawText(fit(bold, c, size, widths[i] - 8), { x: x + 4, y: y - hh + 6.5, size, font: bold, color: rgb(1, 1, 1) });
      x += widths[i];
    });
    y -= hh;
  };
  const footer = () => {
    page.drawText(safe(`Udskrevet ${formatDateDa(todayISO())} · Side ${pageNo}`), { x: margin, y: margin / 2, size: 8, font, color: muted });
  };

  drawHeader(true);
  t.rows.forEach((row, idx) => {
    const cellLines = row.map((v, i) => (i < fixedCols ? [fit(font, v, size, widths[i] - 8)] : wrap(font, v || "-", size, widths[i] - 8)));
    const rh = Math.max(...cellLines.map((l) => l.length)) * lineH + 8;
    if (y - rh < margin + 10) {
      footer();
      page = pdf.addPage([W, H]);
      pageNo++;
      y = H - margin;
      drawHeader(false);
    }
    if (idx % 2 === 1) page.drawRectangle({ x: margin, y: y - rh, width: tableW, height: rh, color: lavender });
    let x = margin;
    cellLines.forEach((lines, i) => {
      lines.forEach((l, li) => {
        page.drawText(l, { x: x + 4, y: y - 4 - size - li * lineH + 1, size, font: i === 0 ? bold : font, color: row[i] ? text : muted });
      });
      x += widths[i];
    });
    page.drawLine({ start: { x: margin, y: y - rh }, end: { x: margin + tableW, y: y - rh }, thickness: 0.5, color: hex("#E9D5FF") });
    y -= rh;
  });
  if (!t.rows.length) page.drawText("Ingen møder i perioden.", { x: margin, y: y - 20, size: 10, font, color: muted });
  footer();
  return pdf.save();
}
