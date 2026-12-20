/** Date helpers working on ISO date strings (YYYY-MM-DD) in UTC to avoid timezone drift. */

export type ISODate = string;

export const WEEKDAYS_DA = ["Søndag", "Mandag", "Tirsdag", "Onsdag", "Torsdag", "Fredag", "Lørdag"] as const;
export const WEEKDAYS_DA_SHORT = ["Søn", "Man", "Tir", "Ons", "Tor", "Fre", "Lør"] as const;
export const MONTHS_DA = [
  "januar", "februar", "marts", "april", "maj", "juni",
  "juli", "august", "september", "oktober", "november", "december",
] as const;
/** Display order for weekday pickers: Monday first. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== "string" || !ISO_RE.test(value)) return false;
  const d = new Date(value + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function toDate(iso: ISODate): Date {
  return new Date(iso + "T00:00:00Z");
}

export function fromDate(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: ISODate, days: number): ISODate {
  const d = toDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return fromDate(d);
}

export function addMonths(iso: ISODate, months: number): ISODate {
  const d = toDate(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fromDate(d);
}

export function weekdayOf(iso: ISODate): number {
  return toDate(iso).getUTCDay();
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
}

export function monthKey(iso: ISODate): string {
  return iso.slice(0, 7);
}

export function startOfMonth(iso: ISODate): ISODate {
  return iso.slice(0, 8) + "01";
}

export function endOfMonth(iso: ISODate): ISODate {
  const d = toDate(startOfMonth(iso));
  return fromDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

export function eachDay(start: ISODate, end: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let cur = start; cur <= end; cur = addDays(cur, 1)) out.push(cur);
  return out;
}

/** Today in Europe/Copenhagen. */
export function todayISO(): ISODate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Copenhagen",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return parts;
}

export function formatDateDa(iso: ISODate, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const d = toDate(iso);
  const base = `${d.getUTCDate()}. ${MONTHS_DA[d.getUTCMonth()]}`;
  const withYear = opts.year === false ? base : `${base} ${d.getUTCFullYear()}`;
  return opts.weekday ? `${WEEKDAYS_DA[d.getUTCDay()]} ${withYear}` : withYear;
}

export function formatShortDa(iso: ISODate): string {
  const d = toDate(iso);
  return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`;
}

export function monthLabelDa(iso: ISODate): string {
  const d = toDate(iso);
  const m = MONTHS_DA[d.getUTCMonth()];
  return `${m.charAt(0).toUpperCase()}${m.slice(1)} ${d.getUTCFullYear()}`;
}
