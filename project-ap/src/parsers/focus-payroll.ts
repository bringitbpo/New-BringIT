// Focus Payroll Report (.xlsx): per employee, one row per shift (date/time in and out, hours, rate, pay), overtime
// rows marked W/D/B/6/7, a Totals row per employee and Grand Totals.
// Employee ID numbers in the report are never read or kept.
// The "Online Order" entry is the POS's online-ordering account, not a person, so it is left out of labor.

import { readXlsx, excelDate, type CellValue } from '../ingest/xlsx.ts';
import { cellCents, formatCents, sumCents, type Cents } from '../money.ts';
import { storeByNumber } from '../config/stores.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';
import type { ParseResult } from './types.ts';

// Column positions in the export (0-based). The header row is checked so a layout change stops with an error.
const COL = { name: 3, dateIn: 5, dateOut: 8, hours: 17, rate: 19, pay: 21, ot: 23, totalPay: 24 };

export interface PayrollShift {
  job: string;
  date: ISODate;
  /** Hours worked in hundredths, exactly as Focus prints them (7.25 h = 725). */
  centiHours: number;
  rateCents: Cents;
  payCents: Cents;
  /** Overtime code from Focus: W weekly, D daily, B double time, 6/7 consecutive day. Undefined for regular time. */
  overtime?: string;
  /** The part of this shift Focus counted as overtime (its split line), when there is one. */
  overtimeCentiHours?: number;
  overtimePayCents?: Cents;
}

export interface PayrollEmployee {
  name: string;
  shifts: PayrollShift[];
  centiHours: number;
  payCents: Cents;
}

export interface FocusPayroll {
  store?: string;
  from: ISODate;
  to: ISODate;
  employees: PayrollEmployee[];
  centiHours: number;
  payCents: Cents;
}

const str = (v: CellValue | undefined) => String(v ?? '').trim();
const hours = (v: CellValue | undefined) => Math.round(Number(v ?? 0) * 100);

export function parseFocusPayroll(file: Buffer): ParseResult<FocusPayroll> {
  const sheet = readXlsx(file)[0];
  if (!sheet) throw new Error('Focus payroll file has no sheet');
  const rows = sheet.rows;
  const flags: Flag[] = [];
  const all = rows.map((r) => r.map(str).join(' '));
  const period = all.join(' ').match(/Payroll Report for (\d{1,2})\/(\d{1,2})\/(\d{4}) - (\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!period) throw new Error('Report layout changed: no "Payroll Report for <dates>" title');
  const iso = (m: string, d: string, y: string) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const header = rows.find((r) => str(r[COL.hours]) === 'Hours');
  if (!header || !/^Rate/.test(str(header[COL.rate - 1]) || str(header[COL.rate])) || !/^Total Pay/.test(str(header[COL.totalPay])))
    throw new Error('Report layout changed: Focus payroll columns moved');
  const storeLine = rows.map((r) => str(r[2])).find((s) => /^CSC-\d+/.test(s)) ?? '';
  const store = storeByNumber(storeLine.match(/^CSC-(\d+)/)?.[1] ?? '')?.code;
  if (!store) flags.push({ severity: 'important', code: 'store_unknown', message: `Focus payroll: "${storeLine}" is not linked to a store.` });

  const employees: PayrollEmployee[] = [];
  let cur: PayrollEmployee | undefined;
  let grand: { centiHours: number; payCents: Cents } | undefined;
  // Focus prints an overtime split line just above the shift it belongs to.
  let pendingOt: { centiHours: number; payCents: Cents } | undefined;
  for (const r of rows) {
    const label = str(r[COL.name]);
    const dateIn = r[COL.dateIn];
    if (/^Grand Totals/i.test(label)) { grand = { centiHours: hours(r[COL.hours]), payCents: cellCents(r[COL.totalPay]) }; continue; }
    if (/^Totals /i.test(label) && cur) {
      const reported = cellCents(r[COL.totalPay]);
      const sum = sumCents(cur.shifts.map((s) => s.payCents));
      const withOt = sum + sumCents(cur.shifts.map((s) => s.overtimePayCents ?? 0));
      if (reported !== sum && reported !== withOt) flags.push({ severity: 'important', code: 'total_mismatch', store,
        message: `${store ?? 'Focus'} payroll: ${cur.name}'s shifts add up to ${formatCents(sum)} but the total says ${formatCents(reported)}.` });
      cur.payCents = reported;
      cur.centiHours = hours(r[COL.hours]);
      continue;
    }
    if (/ID1:/.test(str(dateIn))) { cur = { name: label, shifts: [], centiHours: 0, payCents: 0 }; employees.push(cur); continue; }
    if (!cur) continue;
    const ot = str(r[COL.ot]).replace(/^-/, '') || undefined;
    if (typeof dateIn === 'number' && label) {
      cur.shifts.push({ job: label, date: excelDate(dateIn), centiHours: hours(r[COL.hours]), rateCents: cellCents(r[COL.rate]),
        payCents: cellCents(r[COL.pay]), overtime: ot, overtimeCentiHours: pendingOt?.centiHours, overtimePayCents: pendingOt?.payCents });
      pendingOt = undefined;
    } else if (!label && ot && r[COL.hours] !== null && r[COL.hours] !== '') {
      pendingOt = { centiHours: hours(r[COL.hours]), payCents: cellCents(r[COL.pay]) };
    }
  }
  // Focus prints a name with no last name as ", First"; keep just the name.
  for (const e of employees) e.name = e.name.replace(/^,\s*/, '').trim();
  const people = employees.filter((e) => !e.shifts.every((s) => /online order/i.test(s.job)) && !/^order, online$/i.test(e.name));
  const payCents = sumCents(people.map((e) => e.payCents));
  if (grand && grand.payCents !== sumCents(employees.map((e) => e.payCents))) flags.push({ severity: 'important', code: 'total_mismatch', store,
    message: `${store ?? 'Focus'} payroll: employees add up to ${formatCents(sumCents(employees.map((e) => e.payCents)))} but Grand Totals say ${formatCents(grand.payCents)}.` });
  return {
    data: { store, from: iso(period[1], period[2], period[3]), to: iso(period[4], period[5], period[6]), employees: people,
      centiHours: people.reduce((a, e) => a + e.centiHours, 0), payCents },
    flags,
  };
}
