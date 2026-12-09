// Sygma "Invoice Detail Download" (.xls/.xlsx), one row per invoice line.
// Food cost = full invoice total. ExtendedPrice already includes the line's sales tax; fuel surcharges are lines too.

import { readXlsx, sheetRecords, excelDate } from '../ingest/xlsx.ts';
import { cellCents, formatCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

export interface VendorInvoice {
  vendor: 'Sygma' | 'PFG';
  store?: string;
  invoiceNumber: string;
  date: ISODate;
  totalCents: Cents;
  taxCents: Cents;
  lines: number;
}

export function parseSygma(file: Buffer): ParseResult<VendorInvoice[]> {
  const sheet = readXlsx(file)[0];
  if (!sheet) throw new Error('Sygma file has no sheet');
  const rows = sheetRecords(sheet, ['TransactionType', 'InvoiceNumber', 'InvoiceDate', 'ExtendedPrice', 'SalesTax', 'StoreNumber']);
  const flags: Flag[] = [];
  const invoices = new Map<string, VendorInvoice>();
  for (const r of rows) {
    const number = String(r['InvoiceNumber']);
    const store = storeByNumber(String(r['StoreNumber'] ?? ''));
    const inv = invoices.get(number) ?? { vendor: 'Sygma', store: store?.code, invoiceNumber: number,
      date: excelDate(r['InvoiceDate']), totalCents: 0, taxCents: 0, lines: 0 } as VendorInvoice;
    inv.totalCents += cellCents(r['ExtendedPrice']);
    inv.taxCents += cellCents(r['SalesTax']);
    inv.lines += 1;
    invoices.set(number, inv);
    if (String(r['TransactionType']).trim() !== 'I') {
      flags.push({ severity: 'important', code: 'sygma_credit', store: store?.code,
        message: `${store?.code ?? '?'}: Sygma invoice ${number} has a "${r['TransactionType']}" line (${formatCents(cellCents(r['ExtendedPrice']))}). Check if it's a credit.` });
    }
  }
  return { data: [...invoices.values()], flags };
}
