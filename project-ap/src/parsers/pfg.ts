// Performance Foodservice (PFG) invoice PDF text (pdftotext -layout). Reads invoice number, date,
// deliver-to name and the totals block (SUB TOTAL, TAX, [DEPOSITS], INVOICE TOTAL).
// Built from one sample invoice: needs more samples (multi-page invoices, credits) to harden.

import { cellCents, formatCents } from '../money.ts';
import { excelDate } from '../ingest/xlsx.ts';
import { storeByText } from '../config/stores.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';
import type { VendorInvoice } from './sygma.ts';

const AMOUNT = /-?\d[\d,]*\.\d{2}|-?\.\d{2}/g;

export function parsePfg(pages: string[][]): ParseResult<VendorInvoice[]> {
  const flags: Flag[] = [];
  const data: VendorInvoice[] = [];
  let current: VendorInvoice | undefined;
  for (const lines of pages) {
    const head = lines.findIndex((l) => /DATE\s+INVOICE NO\./.test(l));
    if (head >= 0) {
      const m = lines.slice(head + 1, head + 4).map((l) => l.match(/(\d{2}\/\d{2}\/\d{2})\s+(\d{5,})\s*$/)).find(Boolean);
      const deliverTo = (lines[head + 1] ?? '').trim().split(/\s{2,}/)[0] ?? '';
      const address = (lines[head + 2] ?? '').trim().split(/\s{2,}/)[0] ?? '';
      if (m && m[2] !== current?.invoiceNumber) {
        const store = storeByText(`${deliverTo} ${address}`);
        current = { vendor: 'PFG', store: store?.code, invoiceNumber: m[2], date: excelDate(m[1]), totalCents: 0, taxCents: 0, lines: 0 };
        data.push(current);
        if (!store) flags.push({ severity: 'important', code: 'store_unknown',
          message: `PFG invoice ${m[2]}: delivery address "${deliverTo}, ${address}" doesn't match a store.` });
      }
    }
    if (!current) continue;
    const label = lines.findIndex((l) => /SUB TOTAL\s+TAX\s+DEPOSITS\s+INVOICE TOTAL/.test(l));
    if (label < 0) continue;
    const numbers = lines.slice(Math.max(0, label - 4), label).reverse().map((l) => l.match(AMOUNT) ?? []).find((a) => a.length >= 3);
    if (!numbers) {
      flags.push({ severity: 'important', code: 'pfg_total_missing', store: current.store,
        message: `PFG invoice ${current.invoiceNumber}: couldn't read the totals. An agent should enter them.` });
      continue;
    }
    const [sub, tax, ...rest] = numbers.slice(-4).length === 4 ? numbers.slice(-4) : numbers.slice(-3);
    const total = cellCents(rest.at(-1));
    const deposits = rest.length === 2 ? cellCents(rest[0]) : 0;
    current.taxCents = cellCents(tax);
    current.totalCents = total;
    if (cellCents(sub) + current.taxCents + deposits !== total) {
      flags.push({ severity: 'important', code: 'pfg_total_check', store: current.store,
        message: `PFG invoice ${current.invoiceNumber}: subtotal ${sub} + tax ${tax} doesn't equal the total ${formatCents(total)}. An agent should check it.` });
    }
  }
  return { data, flags };
}
