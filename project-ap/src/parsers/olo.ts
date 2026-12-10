// Olo Itemized Orders (.xlsx): one row per order that came through Olo, from every provider (the Cold Stone website
// and app, plus Uber, DoorDash and Grubhub orders injected into the POS). AP counts the store's own website and app
// orders as the "Olo" channel. Third-party orders are counted separately, so they are not added twice.

import { readXlsx, sheetRecords } from '../ingest/xlsx.ts';
import { cellCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult, PlatformDay } from './types.ts';

const THIRD_PARTY = /^(uber|doordash|grubhub|ezcater)/i;

export interface OloProviderDay { date: ISODate; provider: string; orders: number; subtotalCents: Cents }

export interface OloReport {
  store?: string;
  /** Website and app orders only (the Olo channel), per day. */
  days: PlatformDay[];
  /** Every provider per day, including third parties, for cross-checks. */
  providers: OloProviderDay[];
}

/** "11/30/2026 11:51:08 AM" -> "2026-11-30" */
function placedDate(v: unknown): ISODate {
  const m = String(v ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) throw new Error(`Olo report: can't read the order time "${String(v)}".`);
  return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

export function parseOlo(file: Buffer): ParseResult<OloReport> {
  const sheet = readXlsx(file)[0];
  if (!sheet) throw new Error('Olo file has no sheet');
  const rows = sheetRecords(sheet, ['Ref', 'Ordering Provider', 'Time Placed', 'Subtotal', 'Order ID']).filter((r) => r['Order ID'] !== null);
  const flags: Flag[] = [];
  const refs = [...new Set(rows.map((r) => String(r['Ref'] ?? '')))];
  const store = refs.length === 1 ? storeByNumber(refs[0])?.code : undefined;
  if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Olo report: store ${refs.join(', ') || '(blank)'} is not linked to one store.` });

  const byKey = new Map<string, OloProviderDay>();
  for (const r of rows) {
    const date = placedDate(r['Time Placed']);
    const provider = String(r['Ordering Provider'] ?? '').trim() || 'Unknown';
    const k = `${date}|${provider}`;
    const cur = byKey.get(k) ?? { date, provider, orders: 0, subtotalCents: 0 };
    cur.orders += 1;
    cur.subtotalCents += cellCents(r['Subtotal']);
    byKey.set(k, cur);
  }
  const providers = [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.provider.localeCompare(b.provider));
  // Every day with any Olo order gets a website/app row, even with $0, so "no web orders" isn't read as "no report".
  const own = new Map<ISODate, PlatformDay>();
  for (const date of new Set(providers.map((p) => p.date))) own.set(date, { platform: 'Olo', store, brand: 'CSC', date, salesCents: 0, orders: 0 });
  for (const p of providers.filter((x) => !THIRD_PARTY.test(x.provider))) {
    const d = own.get(p.date) ?? { platform: 'Olo', store, brand: 'CSC', date: p.date, salesCents: 0, orders: 0 };
    d.salesCents += p.subtotalCents;
    d.orders = (d.orders ?? 0) + p.orders;
    own.set(p.date, d);
  }
  return { data: { store, days: [...own.values()], providers }, flags };
}
