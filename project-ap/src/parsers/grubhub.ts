// Grubhub transaction CSV (one row per order or adjustment) with full payout detail.
//   net payout = merchant total + commission + delivery commission + GH+ commission + processing fee
//                + withheld tax + merchant-funded promotion + merchant-funded loyalty   (fees are negative)

import { csvRecords } from '../ingest/csv.ts';
import { cellCents, formatCents } from '../money.ts';
import { storeByNumber, storeByText } from '../config/stores.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult, PlatformDay } from './types.ts';

const FEES = ['commission', 'delivery_commission', 'gh_plus_commission', 'processing_fee'];
const PROMOS = ['merchant_funded_promotion', 'merchant_funded_loyalty'];
const TAX = ['withheld_tax'];
const REQUIRED = ['order_number', 'order_date', 'store_number', 'store_name', 'street_address', 'transaction_type',
  'subtotal', 'merchant_total', 'merchant_net_total', ...FEES, ...PROMOS, ...TAX];

export function parseGrubhub(text: string): ParseResult<PlatformDay[]> {
  const rows = csvRecords(text, REQUIRED);
  const flags: Flag[] = [];
  const days = new Map<string, PlatformDay>();
  for (const r of rows) {
    const store = storeByNumber(r['store_number']) ?? storeByText(r['street_address']);
    const date = r['order_date'];
    const key = `${store?.code}|${date}`;
    const day = days.get(key) ?? { platform: 'Grubhub', store: store?.code, brand: 'CSC', date, salesCents: 0, orders: 0,
      feesCents: 0, promoCents: 0, taxWithheldCents: 0, netPayoutCents: 0, cancelledOrders: 0 } as PlatformDay;
    const sum = (cols: string[]) => cols.reduce((a, f) => a + cellCents(r[f]), 0);
    const fees = sum(FEES);
    const promos = sum(PROMOS);
    const tax = sum(TAX);
    const net = cellCents(r['merchant_net_total']);
    const expected = cellCents(r['merchant_total']) + fees + promos + tax;
    if (Math.abs(expected - net) > 1) {
      flags.push({ severity: 'important', code: 'payout_math', store: store?.code,
        message: `${store?.code ?? '?'}: Grubhub order ${r['order_number']} pays ${formatCents(net)}, but its total minus fees is ${formatCents(expected)}.` });
    }
    const isOrder = /order/i.test(r['transaction_type']);
    if (/cancel/i.test(r['transaction_type'])) day.cancelledOrders! += 1;
    if (isOrder) { day.orders! += 1; day.salesCents += cellCents(r['subtotal']); }
    else flags.push({ severity: 'info', code: 'gh_adjustment', store: store?.code,
      message: `${store?.code ?? '?'}: Grubhub ${r['transaction_type']} on ${date} for ${formatCents(net)} (order ${r['order_number']}).` });
    day.feesCents! += fees;
    day.promoCents! += promos;
    day.taxWithheldCents! += tax;
    day.netPayoutCents! += net;
    days.set(key, day);
    if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Grubhub: order ${r['order_number']} is for an unknown store (${r['store_number']}).` });
  }
  return { data: [...days.values()], flags };
}
