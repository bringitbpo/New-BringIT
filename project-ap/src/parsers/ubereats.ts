// Uber Eats sales CSV. Two export types exist:
//  - Store summary (Store, Store ID, Sales, Orders ...): one row per store/brand. Preferred.
//  - Item summary (Item, Sales, Items Sold ...): no store name and no order count. AP flags it.

import { csvRecords, parseCsv } from '../ingest/csv.ts';
import { cellCents, sumCents } from '../money.ts';
import { storeByNumber, storeByText } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult, PlatformDay } from './types.ts';

/** `date` and `storeHint` come from the file name when the report itself doesn't carry them. */
export function parseUberEats(text: string, date?: ISODate, storeHint?: string): ParseResult<PlatformDay[]> {
  const header = (parseCsv(text)[0] ?? []).map((h) => h.trim());
  const flags: Flag[] = [];
  if (header.includes('Store')) {
    const rows = csvRecords(text, ['Store', 'Store ID', 'Sales', 'Orders']);
    const data = rows.map((r): PlatformDay => {
      const store = storeByNumber(r['Store ID']) ?? storeByText(`${r['Store']} ${r['Address'] ?? ''}`);
      if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Uber Eats: unknown store "${r['Store']}" (ID ${r['Store ID']}).` });
      return { platform: 'Uber Eats', store: store?.code, brand: /wetzel/i.test(r['Store']) ? 'WP' : 'CSC', date,
        salesCents: cellCents(r['Sales']), orders: Number(r['Orders']) };
    });
    return { data, flags };
  }
  if (header.includes('Item')) {
    const rows = csvRecords(text, ['Item', 'Sales']);
    flags.push({ severity: 'info', code: 'ue_item_report', store: storeHint,
      message: `${storeHint ?? 'A store'}: Uber Eats report is the item breakdown, which has no store name or order count. Please export the store summary instead.` });
    return { data: [{ platform: 'Uber Eats', store: storeHint, brand: 'CSC', date, salesCents: sumCents(rows.map((r) => cellCents(r['Sales']))) }], flags };
  }
  throw new Error('Report layout changed: Uber Eats file has neither a Store nor an Item column');
}
