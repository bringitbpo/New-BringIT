// Focus "Net Sales By Concept" PDF text (pdftotext -layout). One row per store:
//   11/30/2026   23812   12,176.09   23812   12,176.09
//   date         store   myFocus     store   Cold Stone (concept)

import { cellCents, formatCents, sumCents, type Cents } from '../money.ts';
import { excelDate } from '../ingest/xlsx.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

export interface FocusSales {
  store?: string;
  storeNumber: string;
  date: ISODate;
  myFocusCents: Cents;
  coldStoneCents: Cents;
}

const ROW = /^\s*(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{4,6})\s+([\d,]+\.\d{2})\s+(\d{4,6})\s+([\d,]+\.\d{2})\s*$/;
const TOTALS = /^\s*Totals\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s*$/;

export function parseFocusNetSales(lines: string[]): ParseResult<FocusSales[]> {
  if (!lines.some((l) => /Net Sales/i.test(l))) throw new Error('Not a Focus Net Sales report');
  const flags: Flag[] = [];
  const data: FocusSales[] = [];
  let totals: [Cents, Cents] | undefined;
  for (const line of lines) {
    const m = line.match(ROW);
    if (m) {
      const store = storeByNumber(m[2]);
      data.push({ store: store?.code, storeNumber: m[2], date: excelDate(m[1]), myFocusCents: cellCents(m[3]), coldStoneCents: cellCents(m[5]) });
      continue;
    }
    const t = line.match(TOTALS);
    if (t) totals = [cellCents(t[1]), cellCents(t[2])];
  }
  if (data.length === 0) throw new Error('Report layout changed: no store rows found in the Focus Net Sales report');
  for (const d of data) {
    if (d.myFocusCents !== d.coldStoneCents) {
      flags.push({ severity: 'important', code: 'focus_concept_diff', store: d.store,
        message: `${d.store ?? d.storeNumber}: Focus shows ${formatCents(d.myFocusCents)} in myFocus but ${formatCents(d.coldStoneCents)} under Cold Stone, a ${formatCents(Math.abs(d.myFocusCents - d.coldStoneCents))} difference. Check for sales under another concept.` });
    }
  }
  if (totals) {
    const sum = sumCents(data.map((d) => d.myFocusCents));
    if (sum !== totals[0]) flags.push({ severity: 'important', code: 'total_mismatch',
      message: `Focus report: store rows add up to ${formatCents(sum)} but Totals says ${formatCents(totals[0])}.` });
  }
  return { data, flags };
}
