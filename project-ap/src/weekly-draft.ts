// Builds each store's weekly report from what AP has collected, and lists what's still missing.
// Missing numbers are left at $0.00 in the calculation and named in `missing`, so nothing is silently assumed.

import type { Cents } from './money.ts';
import { type ISODate, daysBetween, parseDate } from './dates.ts';
import { calcStoreWeek, formatStoreWeek, type StoreWeekInput } from './store-weekly-report.ts';
import type { StoreWeekData } from './intake/week-folder.ts';

export interface WeekExtras {
  toastCents?: Cents;
  toastLastYearCents?: Cents;
  cashPaidOutCents?: Cents;
  peanutsCents?: Cents;
  laborCents?: Cents;
}

/** ISO week number (weeks start Monday; week 1 holds the year's first Thursday). Nov 30, 2026 = week 49. */
export function isoWeek(d: ISODate): number {
  const ms = parseDate(d);
  const day = (new Date(ms).getUTCDay() + 6) % 7;
  const thursday = ms + (3 - day) * 86_400_000;
  const jan1 = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1);
  return 1 + Math.floor((thursday - jan1) / (7 * 86_400_000));
}

const us = (d: ISODate) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

/** Sources, best first: the Focus Daily Sales Report and Toast Sales Summary for exactly this period, then the
 *  Focus Net Sales by Concept PDF, then numbers Fahad gives (extras). */
export function draftStoreWeek(s: StoreWeekData, from: ISODate, to: ISODate, extras: WeekExtras = {}) {
  const missing: string[] = [];
  const need = (v: Cents | undefined, label: string): Cents => { if (v === undefined) missing.push(label); return v ?? 0; };
  const wp = s.brands.includes('WP');
  const input: StoreWeekInput = {
    week: daysBetween(from, to) === 6 && new Date(parseDate(from)).getUTCDay() === 1 ? isoWeek(from) : 0, fromLabel: us(from), toLabel: us(to), store: s.name,
    sales: {
      focusCents: need(s.focusDaily?.netSalesCents ?? s.focusCents, 'Focus net sales'),
      toastCents: wp ? need(s.toast?.netSalesCents ?? s.toastWeek?.netSalesCents ?? extras.toastCents, 'Toast net sales') : 0,
    },
    lastYear: {
      focusCents: need(s.focusLastYearCents, 'Last year Focus net sales'),
      toastCents: wp ? need(extras.toastLastYearCents, 'Last year Toast net sales') : 0,
    },
    foodCost: {
      cashCents: need(s.foodPaidOutCents ?? extras.cashPaidOutCents, 'Cash paid-outs (food)'),
      peanutsCents: extras.peanutsCents ?? 0,
      sygmaCents: s.sygmaInvoices.length ? s.sygmaCents : need(undefined, 'Sygma invoices'),
      pfgCents: wp ? (s.pfgInvoices.length ? s.pfgCents : need(undefined, 'PFG invoices')) : 0,
    },
    laborCents: need(s.labor?.laborCents ?? extras.laborCents, 'Labor cost'),
    laborExtraCents: s.labor?.extraCents || undefined,
  };
  if (s.labor?.toConfirm.length) missing.push(`Labor: confirm ${s.labor.toConfirm.join('; ')}`);
  const result = calcStoreWeek(input);
  return { input, result, missing, text: formatStoreWeek(input, result) };
}
