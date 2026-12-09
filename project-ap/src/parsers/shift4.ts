// Shift4 deposit report (.xls that is really .xlsx): one row per card batch, plus a Grand Total row.

import { readXlsx, sheetRecords, excelDate } from '../ingest/xlsx.ts';
import { cellCents, formatCents, sumCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

export interface CardDeposit {
  store?: string;
  merchantId: string;
  reference: string;
  cents: Cents;
  /** Day the card sales were batched (business day). */
  batchDate: ISODate;
  /** Day the money reached the bank. */
  depositDate: ISODate;
}

export function parseShift4(file: Buffer): ParseResult<CardDeposit[]> {
  const sheet = readXlsx(file)[0];
  if (!sheet) throw new Error('Shift4 file has no sheet');
  const rows = sheetRecords(sheet, ['Merchant ID', 'Reference Number', 'Amount', 'Deposit Date', 'Batch Date']);
  const flags: Flag[] = [];
  const data: CardDeposit[] = [];
  let grandTotal: Cents | undefined;
  for (const r of rows) {
    const id = String(r['Merchant ID'] ?? '');
    if (/grand total/i.test(id)) { grandTotal = cellCents(r['Amount']); continue; }
    const store = storeByNumber(id);
    if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Shift4: merchant ID ${id} is not linked to a store.` });
    data.push({ store: store?.code, merchantId: id, reference: String(r['Reference Number'] ?? ''), cents: cellCents(r['Amount']),
      batchDate: excelDate(r['Batch Date']), depositDate: excelDate(r['Deposit Date']) });
  }
  const sum = sumCents(data.map((d) => d.cents));
  if (grandTotal !== undefined && grandTotal !== sum) {
    flags.push({ severity: 'important', code: 'total_mismatch', store: data[0]?.store,
      message: `Shift4 report: rows add up to ${formatCents(sum)} but the Grand Total says ${formatCents(grandTotal)}.` });
  }
  return { data, flags };
}
