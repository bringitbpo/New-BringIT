// DoorDash order-level sales CSV (one row per order). Customer names are not kept.

import { csvRecords } from '../ingest/csv.ts';
import { cellCents } from '../money.ts';
import { storeByNumber, storeByText } from '../config/stores.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult, PlatformDay } from './types.ts';

const REQUIRED = ['Order ID', 'Store name', 'Merchant supplied store ID', 'Store address', 'Order placed date',
  'Is cancelled', 'Is missing or incorrect', 'Error charge', 'Subtotal'];

export function parseDoorDash(text: string): ParseResult<PlatformDay[]> {
  const rows = csvRecords(text, REQUIRED);
  const flags: Flag[] = [];
  const days = new Map<string, PlatformDay>();
  const listings = new Set<string>();
  for (const r of rows) {
    const store = storeByNumber(r['Merchant supplied store ID']) ?? storeByText(`${r['Store name']} ${r['Store address']}`);
    listings.add(`${store?.code ?? '?'}|${r['Store name']}`);
    const date = r['Order placed date'];
    const key = `${store?.code}|${date}`;
    const day = days.get(key) ?? { platform: 'DoorDash', store: store?.code, brand: 'CSC', date, salesCents: 0, orders: 0,
      cancelledOrders: 0, problemOrders: 0, errorChargeCents: 0 } as PlatformDay;
    if (r['Is cancelled'] === 'true') day.cancelledOrders! += 1;
    else { day.salesCents += cellCents(r['Subtotal']); day.orders! += 1; }
    if (r['Is missing or incorrect'] === 'true') day.problemOrders! += 1;
    day.errorChargeCents! += Math.abs(cellCents(r['Error charge']));
    days.set(key, day);
    if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `DoorDash: order ${r['Order ID']} is for an unknown store (${r['Store name']}).` });
  }
  const perStore = new Map<string, string[]>();
  for (const l of listings) { const [code, name] = l.split('|'); perStore.set(code, [...(perStore.get(code) ?? []), name]); }
  for (const [code, names] of perStore) {
    if (names.length > 1) flags.push({ severity: 'info', code: 'multiple_listings', store: code,
      message: `${code}: DoorDash shows orders under ${names.length} store listings (${names.join('; ')}). Check that both are expected.` });
  }
  return { data: [...days.values()], flags };
}
