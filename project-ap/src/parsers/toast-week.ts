// Toast weekly sales report (.xlsx, "salesKpisWithTotals"): one row per day of the week (Mon..Sun) plus WEEK_TO_DATE.
// The rows carry day names only, so AP maps them onto the Monday-to-Sunday week being checked.
// PRIOR_PERIOD columns are the week before, not last year.

import { readXlsx, sheetRecords } from '../ingest/xlsx.ts';
import { cellCents, formatCents, sumCents, type Cents } from '../money.ts';
import { addDays, parseDate, type ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface ToastWeek {
  store?: string;
  from: ISODate;
  to: ISODate;
  days: { date: ISODate; netSalesCents: Cents; guests: number }[];
  netSalesCents: Cents;
  priorWeekNetSalesCents: Cents;
}

/** `from` must be the Monday of the week. */
export function parseToastWeek(file: Buffer, from: ISODate, store?: string): ParseResult<ToastWeek> {
  if (new Date(parseDate(from)).getUTCDay() !== 1) throw new Error(`Toast weekly report: the week must start on a Monday (got ${from}).`);
  const sheet = readXlsx(file)[0];
  if (!sheet) throw new Error('Toast weekly file has no sheet');
  const rows = sheetRecords(sheet, ['DAY_OF_WEEK', 'NET_SALES', 'PRIOR_PERIOD_NET_SALES', 'GUEST_COUNT']);
  const flags: Flag[] = [];
  const total = rows.find((r) => String(r['DAY_OF_WEEK']).toUpperCase() === 'WEEK_TO_DATE');
  if (!total) throw new Error('Report layout changed: Toast weekly report has no WEEK_TO_DATE row');
  const days = DAYS.map((name, i) => {
    const r = rows.find((x) => String(x['DAY_OF_WEEK']).slice(0, 3).toLowerCase() === name.toLowerCase());
    return { date: addDays(from, i), netSalesCents: r ? cellCents(r['NET_SALES']) : 0, guests: Number(r?.['GUEST_COUNT'] ?? 0), found: !!r };
  });
  const netSalesCents = cellCents(total['NET_SALES']);
  const sum = sumCents(days.map((d) => d.netSalesCents));
  if (sum !== netSalesCents) flags.push({ severity: 'important', code: 'total_mismatch', store,
    message: `Toast weekly report: the days add up to ${formatCents(sum)} but the week total says ${formatCents(netSalesCents)}.` });
  return {
    data: { store, from, to: addDays(from, 6), days: days.filter((d) => d.found).map(({ found: _, ...d }) => d), netSalesCents,
      priorWeekNetSalesCents: cellCents(total['PRIOR_PERIOD_NET_SALES']) },
    flags,
  };
}
