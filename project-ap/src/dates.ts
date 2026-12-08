// Dates are plain "YYYY-MM-DD" strings (store-local business days). Math is done in UTC to avoid time-zone shifts.

export type ISODate = string;

const DAY_MS = 86_400_000;

export function parseDate(d: ISODate): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Not a date: "${d}"`);
  const ms = Date.parse(`${d}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Not a date: "${d}"`);
  return ms;
}

export function fromMs(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(d: ISODate, days: number): ISODate {
  return fromMs(parseDate(d) + days * DAY_MS);
}

export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((parseDate(to) - parseDate(from)) / DAY_MS);
}

export function inRange(d: ISODate, from: ISODate, to: ISODate): boolean {
  return d >= from && d <= to;
}

export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

/** Builds a date, clamping the day to the month's last day (e.g. the 31st in February -> Feb 28/29). */
export function makeDate(year: number, month1to12: number, day: number): ISODate {
  const d = Math.min(day, daysInMonth(year, month1to12));
  return `${year}-${String(month1to12).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "2026-12-05" -> "Dec 5" */
export function shortDate(d: ISODate): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
}
