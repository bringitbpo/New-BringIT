// ezCater Financial Report (.xlsx): one row per payout ("Sent On"), with the order count, food total and every fee.
// It is by payout date, not order date, so AP uses it for payouts and fees, not for the daily channel check.

import { readXlsx, sheetRecords, excelDate } from '../ingest/xlsx.ts';
import { cellCents, formatCents, sumCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

const FEES = ['Commission', 'Payment Transaction Fee', 'Marketplace Fees Tax', 'Preferred Partner Program'];
const AMOUNTS = ['Food Total', 'Promotion', 'Delivery Fee', 'Commission', 'Sales Tax', 'Sales Tax Remitted by ezCater', 'Tip',
  'Payment Transaction Fee', 'Marketplace Fees Tax', 'Adjustments', 'Discounts', 'Misc Fees', 'Preferred Partner Program', 'Rewards'];

export interface EzcaterPayout {
  store?: string;
  sentOn: ISODate;
  orders: number;
  foodCents: Cents;
  /** Delivery fee charged to the customer, less what ezCater takes back for delivering (Misc Fees). */
  deliveryFeeCents: Cents;
  /** Commission, transaction and partner fees (negative). */
  feesCents: Cents;
  /** Adjustments, discounts and promotions (negative or zero). */
  adjustmentsCents: Cents;
  totalDueCents: Cents;
}

export function parseEzcater(file: Buffer): ParseResult<EzcaterPayout[]> {
  const sheet = readXlsx(file)[0];
  if (!sheet) throw new Error('ezCater file has no sheet');
  const rows = sheetRecords(sheet, ['Sent On', 'Recipient Name', 'Order Count', 'Caterer Total Due', ...AMOUNTS]);
  const flags: Flag[] = [];
  const data: EzcaterPayout[] = [];
  for (const r of rows) {
    const name = String(r['Recipient Name'] ?? '');
    const store = storeByNumber(name.match(/#\s*(\d+)/)?.[1] ?? '')?.code;
    if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `ezCater: "${name}" is not linked to a store.` });
    const c = (k: string) => cellCents(r[k]);
    const p: EzcaterPayout = {
      store, sentOn: excelDate(r['Sent On']), orders: Number(r['Order Count'] ?? 0),
      foodCents: c('Food Total'), deliveryFeeCents: c('Delivery Fee') + c('Misc Fees'),
      feesCents: sumCents(FEES.map(c)), adjustmentsCents: sumCents(['Adjustments', 'Discounts', 'Promotion', 'Rewards'].map(c)),
      totalDueCents: c('Caterer Total Due'),
    };
    const sum = sumCents(AMOUNTS.map(c));
    if (Math.abs(sum - p.totalDueCents) > 1) flags.push({ severity: 'important', code: 'payout_math', store,
      message: `${store ?? 'ezCater'}, ezCater payout ${p.sentOn}: the lines add up to ${formatCents(sum)} but the payout is ${formatCents(p.totalDueCents)}.` });
    data.push(p);
  }
  return { data, flags };
}
