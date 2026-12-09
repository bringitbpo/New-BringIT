// Toast "Sales Summary" (CSV export, any date range). Net sales = "Net sales" in the Revenue summary.
// Also reads tax, payments by type (cash, card, online by platform), voids, unpaid orders, discounts
// and the cash deposit lines.

import { parseCsv } from '../ingest/csv.ts';
import { cellCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

export interface ToastSummary {
  store?: string;
  storeLabel: string;
  from: ISODate;
  to: ISODate;
  netSalesCents: Cents;
  grossSalesCents: Cents;
  discountsCents: Cents;
  refundsCents: Cents;
  taxCents: Cents;
  deferredCents: Cents;
  deferredTaxCents: Cents;
  totalCents: Cents;
  orders: number;
  cashCents: Cents;
  cardCents: Cents;
  otherCents: Cents;
  /** "Online Payment - DoorDash" -> cents, etc. */
  onlineByType: Record<string, Cents>;
  paymentsTotalCents: Cents;
  unpaidCents: Cents;
  voids: { orders: number; cents: Cents };
  expectedDepositCents?: Cents;
  actualDepositCents?: Cents;
  cashOverShortCents?: Cents;
}

export function parseToastSummary(text: string): ParseResult<ToastSummary> {
  const rows = parseCsv(text).map((r) => r.map((c) => c.trim()));
  const title = rows[0]?.[0] ?? '';
  const range = title.match(/SalesSummary_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})/);
  if (!range) throw new Error('Not a Toast Sales Summary (first line should be SalesSummary_<from>_<to>)');
  const storeLabel = rows[1]?.[0] ?? '';
  const store = storeByNumber(storeLabel.match(/^(S-?\d{3,4})/)?.[1] ?? '');
  const flags: Flag[] = [];
  if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Toast report: store "${storeLabel}" is not on file.` });

  const value = (label: string): Cents | undefined => {
    const r = rows.find((x) => x[0] === label);
    return r && r[1] !== '' && r[1] !== undefined ? cellCents(r[1]) : undefined;
  };
  const need = (label: string): Cents => {
    const v = value(label);
    if (v === undefined) throw new Error(`Report layout changed: no "${label}" line in the Toast Sales Summary`);
    return v;
  };
  const pay = rows.findIndex((r) => r[0] === 'Payment type');
  const payRows = pay < 0 ? [] : rows.slice(pay + 1, rows.findIndex((r, i) => i > pay && r[0] === 'Total') + 1);
  const amount = (type: string, sub = '') => cellCents(payRows.find((r) => r[0] === type && (r[1] ?? '') === sub)?.[3] ?? '0');
  const onlineByType: Record<string, Cents> = {};
  for (const r of payRows) if (r[0] === 'Other' && r[1]) onlineByType[r[1]] = cellCents(r[3]);
  const orders = rows.find((r) => r[0] === 'Total orders')?.[1];

  const data: ToastSummary = {
    store: store?.code, storeLabel, from: range[1], to: range[2],
    netSalesCents: need('Net sales'),
    grossSalesCents: value('Gross sales') ?? 0,
    discountsCents: value('Sales discounts') ?? 0,
    refundsCents: value('Sales refunds') ?? 0,
    taxCents: value('Tax amount') ?? 0,
    deferredCents: value('Deferred (other)') ?? 0,
    deferredTaxCents: value('deferredTaxAmount') ?? 0,
    totalCents: value('Total') ?? 0,
    orders: Number(orders ?? 0),
    cashCents: amount('Cash'),
    cardCents: amount('Credit/debit'),
    otherCents: amount('Other'),
    onlineByType,
    paymentsTotalCents: amount('Total'),
    unpaidCents: value('Unpaid amount') ?? 0,
    voids: { orders: Number(rows.find((r) => r[0] === 'Void order count')?.[1] ?? 0), cents: value('Void amount') ?? 0 },
    expectedDepositCents: value('Expected deposit'),
    actualDepositCents: value('Actual deposit'),
    cashOverShortCents: value('Cash overage/shortage'),
  };
  return { data, flags };
}
