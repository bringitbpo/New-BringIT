// Weekly labor cost from shifts and hourly rates, with BringIT's pay rules:
//  - Cash employees: every hour at their hourly rate. No overtime premium, no extra hour.
//  - Payroll employees: hours over 40 in the week are paid at 1.5x.
//  - Payroll employees in New York stores (BT, TB, HB, ST): one extra hour of pay for each day worked over 10 hours
//    (NY "spread of hours" rule). Not applied in Waldorf, MD.
// All time is counted in minutes and all money in cents, so there are no rounding errors.

import { type Cents, formatCents } from './money.ts';
import { type ISODate, inRange, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';
import { storeByCode } from './config/stores.ts';

export type PayType = 'cash' | 'payroll';

export interface Employee {
  id: string;
  name: string;
  store: string;
  type: PayType;
  rateCents: Cents;
}

export interface Shift {
  employeeId: string;
  store: string;
  date: ISODate;
  /** "HH:MM" 24-hour. A shift ending after midnight is counted to the next day's end. */
  start?: string;
  end?: string;
  /** Hours worked, when the report gives hours instead of times. */
  hours?: number;
}

export interface LaborOptions {
  /** Weekly hours before overtime. Default 40. */
  overtimeAfterHours?: number;
  /** A payroll day longer than this (NY stores) earns one extra hour. Default 10. */
  extraHourAfterHours?: number;
  /** Rate for the extra hour: the employee's own rate (default) or a fixed rate in cents (e.g. minimum wage). */
  extraHourRateCents?: Cents;
  /** Shifts longer than this are flagged as a likely missed clock-out. Default 14. */
  longShiftHours?: number;
}

export interface EmployeeLabor {
  employeeId: string;
  name: string;
  type: PayType;
  regularMinutes: number;
  overtimeMinutes: number;
  extraHours: number;
  regularCents: Cents;
  overtimeCents: Cents;
  extraHourCents: Cents;
  totalCents: Cents;
}

function minutes(s: Shift): number | undefined {
  if (s.hours !== undefined) return Math.round(s.hours * 60);
  if (!s.start || !s.end) return undefined;
  const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  let diff = toMin(s.end) - toMin(s.start);
  if (diff < 0) diff += 24 * 60;
  return diff;
}

export const hoursText = (min: number) => `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`;

export function weeklyLabor(employees: Employee[], shifts: Shift[], from: ISODate, to: ISODate, options: LaborOptions = {}) {
  const otAfter = (options.overtimeAfterHours ?? 40) * 60;
  const extraAfter = (options.extraHourAfterHours ?? 10) * 60;
  const longShift = (options.longShiftHours ?? 14) * 60;
  const flags: Flag[] = [];
  const results: EmployeeLabor[] = [];
  const week = shifts.filter((s) => inRange(s.date, from, to));

  for (const s of week) {
    if (!employees.some((e) => e.id === s.employeeId)) flags.push({ severity: 'important', code: 'labor_unknown_employee', store: s.store,
      message: `${s.store}, ${shortDate(s.date)}: shift for employee "${s.employeeId}", who has no rate on file.` });
  }

  for (const e of employees) {
    const mine = week.filter((s) => s.employeeId === e.id);
    if (!mine.length) continue;
    const perDay = new Map<ISODate, number>();
    for (const s of mine) {
      const m = minutes(s);
      if (m === undefined) {
        flags.push({ severity: 'important', code: 'labor_shift_incomplete', store: s.store,
          message: `${s.store}, ${shortDate(s.date)}: ${e.name}'s shift has no end time. An agent should fix it.` });
        continue;
      }
      if (m > longShift) flags.push({ severity: 'important', code: 'labor_long_shift', store: s.store,
        message: `${s.store}, ${shortDate(s.date)}: ${e.name} has a ${hoursText(m)} shift. Possibly a missed clock-out.` });
      perDay.set(s.date, (perDay.get(s.date) ?? 0) + m);
    }
    const total = [...perDay.values()].reduce((a, b) => a + b, 0);
    const payroll = e.type === 'payroll';
    const overtimeMinutes = payroll ? Math.max(0, total - otAfter) : 0;
    const regularMinutes = total - overtimeMinutes;
    const ny = storeByCode(e.store)?.state === 'NY';
    const extraHours = payroll && ny ? [...perDay.values()].filter((m) => m > extraAfter).length : 0;

    const regularCents = Math.round((regularMinutes * e.rateCents) / 60);
    const overtimeCents = Math.round((overtimeMinutes * e.rateCents * 1.5) / 60);
    const extraHourCents = extraHours * (options.extraHourRateCents ?? e.rateCents);
    results.push({ employeeId: e.id, name: e.name, type: e.type, regularMinutes, overtimeMinutes, extraHours,
      regularCents, overtimeCents, extraHourCents, totalCents: regularCents + overtimeCents + extraHourCents });
    if (overtimeMinutes > 0) flags.push({ severity: 'info', code: 'labor_overtime', store: e.store,
      message: `${e.store}: ${e.name} worked ${hoursText(total)} this week, ${hoursText(overtimeMinutes)} overtime (${formatCents(overtimeCents)}).` });
  }
  const totalCents = results.reduce((a, r) => a + r.totalCents, 0);
  return { employees: results, totalCents, flags };
}
