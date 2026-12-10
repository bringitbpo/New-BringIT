// Labor cost from the Focus payroll report, using the rules from our CEO:
// - Overtime comes from the report. Payroll employees keep Focus's overtime pay.
// - Cash employees get their own rate for every hour, with no overtime premium.
// - Payroll employees at NY stores get 1 extra hour at their own rate for each day over 10 hours (not overtime).
// Which employees are cash or payroll comes from a list kept outside the code (data/employees.json).

import { type Cents, formatCents, sumCents } from './money.ts';
import { shortDate, type ISODate } from './dates.ts';
import type { Flag } from './flags.ts';
import { storeByCode } from './config/stores.ts';
import type { FocusPayroll, PayrollEmployee } from './parsers/focus-payroll.ts';

export type PayType = 'cash' | 'payroll';
/** Per store code, employee name exactly as Focus prints it -> pay type. */
export type EmployeeTypes = Record<string, Record<string, PayType>>;

export interface LaborLine {
  name: string;
  type?: PayType;
  minutes: number;
  rateCents: Cents;
  reportPayCents: Cents;
  extraHourCents: Cents;
  costCents: Cents;
  longDays: ISODate[];
}

export interface PayrollLabor {
  store?: string;
  laborCents: Cents;
  lines: LaborLine[];
  flags: Flag[];
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** The employee's own (regular) rate: the most common rate on their non-overtime shifts. */
function baseRate(e: PayrollEmployee): Cents {
  const counts = new Map<Cents, number>();
  for (const s of e.shifts) if (!s.overtime && s.rateCents > 0) counts.set(s.rateCents, (counts.get(s.rateCents) ?? 0) + s.minutes);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

export function laborFromPayroll(p: FocusPayroll, types: EmployeeTypes = {}, options: { extraHourAfterMinutes?: number } = {}): PayrollLabor {
  const after = options.extraHourAfterMinutes ?? 600;
  const store = p.store;
  const ny = store ? storeByCode(store)?.state === 'NY' : false;
  const known = new Map(Object.entries(types[store ?? ''] ?? {}).map(([n, t]) => [norm(n), t]));
  const flags: Flag[] = [];
  const unknown: string[] = [];
  const salaried: string[] = [];
  const lines: LaborLine[] = p.employees.map((e) => {
    const type = known.get(norm(e.name));
    const rate = baseRate(e);
    const perDay = new Map<ISODate, number>();
    for (const s of e.shifts) perDay.set(s.date, (perDay.get(s.date) ?? 0) + s.minutes);
    const longDays = [...perDay.entries()].filter(([, m]) => m > after).map(([d]) => d).sort();
    let cost = e.payCents;
    let extra = 0;
    if (rate === 0) salaried.push(e.name);
    if (type === 'cash') cost = Math.round((e.minutes * rate) / 60);
    if (type === 'payroll' && ny) { extra = longDays.length * rate; cost = e.payCents + extra; }
    if (!type) unknown.push(e.name);
    return { name: e.name, type, minutes: e.minutes, rateCents: rate, reportPayCents: e.payCents, extraHourCents: extra, costCents: cost, longDays };
  });
  const label = `${store ?? 'Payroll'}, ${shortDate(p.from)}–${shortDate(p.to)}`;
  if (unknown.length) flags.push({ severity: 'important', code: 'labor_type_unknown', store,
    message: `${label}: ${unknown.length} employee${unknown.length === 1 ? '' : 's'} not on the cash/payroll list (${unknown.join('; ')}). AP used Focus pay for them; overtime and the 10-hour rule may be off.` });
  if (salaried.length) flags.push({ severity: 'important', code: 'labor_no_rate', store,
    message: `${label}: no hourly rate in Focus for ${salaried.join('; ')}. Their pay is not in the labor cost. Add it if they are paid weekly.` });
  for (const l of lines.filter((x) => x.longDays.length && x.type !== 'cash' && ny)) {
    const days = l.longDays.map(shortDate).join(', ');
    flags.push({ severity: 'info', code: 'labor_extra_hour', store,
      message: l.type === 'payroll'
        ? `${label}: ${l.name} worked over 10 hours on ${days}. Added ${formatCents(l.extraHourCents)} (1 extra hour per day).`
        : `${label}: ${l.name} worked over 10 hours on ${days}. If payroll, add 1 hour per day (${formatCents(l.rateCents * l.longDays.length)}).` });
  }
  for (const l of lines.filter((x) => x.type === 'cash' && x.costCents !== x.reportPayCents)) {
    flags.push({ severity: 'info', code: 'labor_cash_overtime', store,
      message: `${label}: ${l.name} is paid cash, so no overtime premium. Labor uses ${formatCents(l.costCents)} instead of Focus's ${formatCents(l.reportPayCents)}.` });
  }
  return { store, laborCents: sumCents(lines.map((l) => l.costCents)), lines, flags };
}
