// Focus "Daily Sales Report" (CSV export). Works for one day or any date range.
// Net sales = the report's "Net Sales" line (Cold Stone's primary net total).
// Also reads cash (gross cash, paid-outs, tips paid out, net cash), card totals, online ordering,
// paid-out categories, third-party order types, and the deposit / over-short line.

import { parseCsv } from '../ingest/csv.ts';
import { excelDate } from '../ingest/xlsx.ts';
import { cellCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

export interface FocusDaily {
  store?: string;
  storeLabel: string;
  from: ISODate;
  to: ISODate;
  netSalesCents: Cents;
  taxCents: Cents;
  totalSalesCents: Cents;
  grossCashCents: Cents;
  paidOutsCents: Cents;
  paidOutCount: number;
  tipsPaidOutCents: Cents;
  ccTipFeeCents: Cents;
  netCashCents: Cents;
  checksCents: Cents;
  /** Visa + MC + Amex + Discover. */
  cardCents: Cents;
  onlineOrderingCents: Cents;
  giftCardRedeemCents: Cents;
  totalPaymentsCents: Cents;
  refundsCents: Cents;
  /** undefined when nobody entered the cash deposit in Focus. */
  cashDepositCents?: Cents;
  overShortCents?: Cents;
  paidOutsByCategory: Record<string, Cents>;
  orderTypes: Record<string, { count: number; cents: Cents }>;
  /** Sales categories, e.g. "CS - Like It" -> cents. */
  categories: Record<string, Cents>;
  voids: { count: number; cents: Cents };
  discountsCents: Cents;
}

const isNum = (s: string) => /^\(?-?\$?[\d,]*\.?\d+\)?$/.test(s.trim());
const money = (s: string | undefined): Cents => {
  const t = (s ?? '').trim();
  if (t === '') return 0;
  const neg = /^\(.*\)$/.test(t);
  const v = cellCents(t.replace(/[()]/g, ''));
  return neg ? -Math.abs(v) : v;
};
const count = (s: string | undefined) => Number((s ?? '0').replace(/,/g, '')) || 0;

/** Label in column B, units in column D, amount in column F (the report's fixed layout). */
interface Row { label: string; cells: string[] }

export function parseFocusDaily(text: string): ParseResult<FocusDaily> {
  const rows: Row[] = parseCsv(text).map((c) => ({ label: (c[1] ?? '').trim(), cells: c.map((x) => x.trim()) }));
  const all = rows.flatMap((r) => r.cells).join(' ');
  const range = all.match(/Daily Sales Report for (\d{1,2}\/\d{1,2}\/\d{4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
  if (!range) throw new Error('Not a Focus Daily Sales Report (no "Daily Sales Report for" date range)');
  const storeLabel = rows.map((r) => r.label).find((l) => /Revenue Center/i.test(l)) ?? '';
  const storeNo = storeLabel.match(/CSC-(\d{4,6})/)?.[1] ?? storeLabel.match(/\b(\d{5})\b/)?.[1] ?? '';
  const store = storeByNumber(storeNo);
  const flags: Flag[] = [];
  if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Focus daily report: store "${storeLabel}" is not on file.` });

  const find = (label: string, nth = 0) => rows.filter((r) => r.label.toLowerCase() === label.toLowerCase())[nth];
  const need = (label: string, col: 3 | 5, nth = 0): Cents => {
    const r = find(label, nth);
    if (!r) throw new Error(`Report layout changed: no "${label}" line in the Focus daily report`);
    return money(r.cells[col]);
  };
  const opt = (label: string, col: 3 | 5, nth = 0): Cents => money(find(label, nth)?.cells[col]);

  // Label/count/amount groups that sit side by side on one row (order types, paid-out categories, discounts).
  const pairs = (row: Row) => {
    const out: { label: string; count: number; cents: Cents }[] = [];
    const c = row.cells;
    for (let i = 1; i < c.length; i++) {
      if (!c[i] || isNum(c[i])) continue;
      const nums: string[] = [];
      for (let j = i + 1; j < c.length && nums.length < 2; j++) {
        if (c[j] === '') continue;
        if (!isNum(c[j])) break;
        nums.push(c[j]);
      }
      if (nums.length === 2) out.push({ label: c[i].replace(/\^/g, ' '), count: count(nums[0]), cents: money(nums[1]) });
    }
    return out;
  };
  const section = (start: string, end?: string) => {
    const a = rows.findIndex((r) => r.label.toLowerCase().startsWith(start.toLowerCase()));
    if (a < 0) return [];
    const b = end ? rows.findIndex((r, i) => i > a && r.label.toLowerCase().startsWith(end.toLowerCase())) : -1;
    return rows.slice(a + 1, b < 0 ? undefined : b);
  };

  const orderTypes: FocusDaily['orderTypes'] = {};
  for (const r of section('Order Types', 'Discounts')) for (const p of pairs(r)) orderTypes[p.label] = { count: p.count, cents: p.cents };
  const lastPaidOuts = rows.map((r, i) => (r.label === 'Paid Outs' && r.cells.slice(2).every((x) => x === '') ? i : -1)).filter((i) => i >= 0).at(-1);
  const paidOutsByCategory: Record<string, Cents> = {};
  if (lastPaidOuts !== undefined) for (const r of rows.slice(lastPaidOuts + 1)) for (const p of pairs(r)) paidOutsByCategory[p.label] = p.cents;

  const categories: Record<string, Cents> = {};
  const catStart = rows.findIndex((r) => r.label === 'Voids');
  const catEnd = rows.findIndex((r) => r.label === 'Totals');
  for (const r of rows.slice(catStart + 1, catEnd)) if (r.label) categories[r.label] = money(r.cells[5]);

  const payRow = rows.find((r) => r.label === 'Total Payments');
  const overShort = payRow?.cells.join(' ').match(/Over\/Short\s*\(\$?(-?[\d,]*\.\d{2})\)/)?.[1];
  const depRow = rows.find((r) => r.cells.some((c) => /^Cash Deposit:/i.test(c)));
  const depIdx = depRow?.cells.findIndex((c) => /^Cash Deposit:/i.test(c)) ?? -1;
  const depVal = depRow?.cells.slice(depIdx + 1).find((c) => c !== '');
  const discounts = rows.find((r) => /^Discounts \(/.test(r.label))?.label.match(/\(\$?([\d,]*\.\d{2})\)/)?.[1];
  const voids = find('Voids');

  const data: FocusDaily = {
    store: store?.code, storeLabel,
    from: excelDate(range[1]), to: excelDate(range[2]),
    netSalesCents: need('Net Sales', 3),
    taxCents: opt('Total Tax', 3),
    totalSalesCents: opt('Total Sales', 3),
    grossCashCents: need('Gross Cash', 5),
    paidOutsCents: opt('Paid Outs', 5, 1) || opt('Paid Outs', 5),
    paidOutCount: count(find('Paid Outs', 1)?.cells[3]),
    tipsPaidOutCents: opt('Tips Paid Out', 5),
    ccTipFeeCents: opt('CC Tip Fee', 5, 1),
    netCashCents: need('Net Cash', 5),
    checksCents: opt('Checks', 5),
    cardCents: ['Visa', 'MC', 'Amex', 'Discover'].reduce((a, l) => a + opt(l, 5), 0),
    onlineOrderingCents: opt('Online^Ordering', 5),
    giftCardRedeemCents: opt('Redeem^Gift Crd', 5),
    totalPaymentsCents: opt('Total Payments', 5),
    refundsCents: opt('Refunds', 5),
    cashDepositCents: depVal && isNum(depVal) ? money(depVal) : undefined,
    overShortCents: overShort !== undefined ? money(overShort) : undefined,
    paidOutsByCategory, orderTypes, categories,
    voids: { count: count(voids?.cells[3]), cents: money(voids?.cells[5]) },
    discountsCents: discounts ? money(discounts) : 0,
  };
  return { data, flags };
}
