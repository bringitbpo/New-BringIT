// Labor cost from the Focus payroll report, using our CEO's rules. AP uses Focus only for the hours; pay is worked out
// from each person's rate on the store's list:
// - Payroll: regular hours (up to 40 a week) x rate, plus hours over 40 x rate x 1.5 (or x 1 for people marked
//   "overtime at straight rate").
// - Cash: all hours x rate, no overtime premium.
// - 10-hour rule (NY stores): each day with MORE than 10.00 hours worked adds 1 hour at the person's own rate, as its
//   own line. Cash and payroll alike; not flat managers.
// - Flat (salaried) managers: their weekly pay, every week, whatever their hours.
// - The store's "Extra" line is added on top; labor % is also shown without it.
// - Each person's pay is rounded to the cent, then the rows are added.
// - Never assume: a name not on the list gets a "possible pay" and AP asks.
// The list (names and rates) is kept outside the code, in data/labor.json.

import { type Cents, formatCents, sumCents } from './money.ts';
import { shortDate, type ISODate } from './dates.ts';
import type { Flag } from './flags.ts';
import { storeByCode } from './config/stores.ts';
import type { FocusPayroll, PayrollEmployee } from './parsers/focus-payroll.ts';

export type PayType = 'cash' | 'payroll';

export interface LaborPerson {
  /** Name as Focus prints it ("Last, First"), or the list spelling if not seen in Focus yet. */
  name: string;
  aliases?: string[];
  type: PayType;
  rateCents: Cents;
  /** Overtime hours paid at the normal rate instead of 1.5x. */
  otAtStraightRate?: boolean;
}

export interface FlatManager { name: string; aliases?: string[]; weeklyCents: Cents }

export interface LaborStoreConfig {
  employees: LaborPerson[];
  flatManagers?: FlatManager[];
  /** Names left out of labor even if they have hours. */
  exclude?: string[];
  /** A fixed weekly amount added as its own line (e.g. "Extra"). */
  extra?: { label: string; cents: Cents };
  /** For a name not on the list: the type and rate to show as "possible pay" while AP asks. */
  fallback?: { type: PayType; rateCents?: Cents };
}

export type LaborConfig = Record<string, LaborStoreConfig>;

export interface LaborLine {
  name: string;
  kind: PayType | 'flat' | 'unknown';
  /** List name it was matched to, when different from the Focus name. */
  matchedAs?: string;
  centiHours: number;
  rateCents: Cents;
  regularCents: Cents;
  overtimeCentiHours: number;
  overtimeCents: Cents;
  tenHourDays: ISODate[];
  tenHourCents: Cents;
  costCents: Cents;
}

export interface PayrollLabor {
  store?: string;
  /** Everything, including the Extra line. */
  laborCents: Cents;
  extraCents: Cents;
  lines: LaborLine[];
  /** Names that need our CEO's answer before the labor number is final. */
  toConfirm: string[];
  flags: Flag[];
}

const WEEK = 4000; // 40.00 hours
const TEN = 1000; // 10.00 hours

const tokens = (s: string) => s.toLowerCase().replace(/[.,()]/g, ' ').split(/\s+/).filter(Boolean).sort();
const sameName = (a: string, b: string) => {
  const x = tokens(a), y = tokens(b);
  return x.length > 0 && x.join(' ') === y.join(' ');
};
const names = (p: { name: string; aliases?: string[] }) => [p.name, ...(p.aliases ?? [])];
const find = <T extends { name: string; aliases?: string[] }>(list: T[] | undefined, name: string) =>
  list?.find((p) => names(p).some((n) => sameName(n, name)));

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** Names on the list that look like this one (a shared or near-identical word). For questions only, never to pay. */
function lookAlikes(name: string, cfg: LaborStoreConfig): string[] {
  const mine = tokens(name).filter((t) => t.length > 2);
  const close = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && editDistance(a, b) <= 2);
  return [...cfg.employees, ...(cfg.flatManagers ?? [])]
    .filter((p) => names(p).some((n) => tokens(n).some((t) => mine.some((m) => close(m, t)))))
    .map((p) => ('type' in p ? `${p.name} (${p.type} ${formatCents(p.rateCents)})` : `${p.name} (flat manager)`));
}

function hourly(e: PayrollEmployee, type: PayType, rate: Cents, straightOt: boolean, tenHourRule: boolean) {
  const perDay = new Map<ISODate, number>();
  for (const s of e.shifts) perDay.set(s.date, (perDay.get(s.date) ?? 0) + s.centiHours);
  const tenHourDays = tenHourRule ? [...perDay].filter(([, h]) => h > TEN).map(([d]) => d).sort() : [];
  const total = e.centiHours;
  const ot = type === 'payroll' ? Math.max(0, total - WEEK) : 0;
  const regularCents = Math.round(((total - ot) * rate) / 100);
  const overtimeCents = Math.round((ot * rate * (straightOt ? 1 : 1.5)) / 100);
  const tenHourCents = tenHourDays.length * rate;
  return { centiHours: total, rateCents: rate, regularCents, overtimeCentiHours: ot, overtimeCents, tenHourDays, tenHourCents,
    costCents: regularCents + overtimeCents + tenHourCents };
}

export function laborFromPayroll(p: FocusPayroll, config: LaborConfig = {}): PayrollLabor {
  const store = p.store;
  const cfg: LaborStoreConfig = config[store ?? ''] ?? { employees: [] };
  const tenHourRule = store ? storeByCode(store)?.state === 'NY' : false;
  const label = `${store ?? 'Payroll'}, ${shortDate(p.from)}–${shortDate(p.to)}`;
  const flags: Flag[] = [];
  const toConfirm: string[] = [];
  const lines: LaborLine[] = [];
  const zero = { centiHours: 0, rateCents: 0, regularCents: 0, overtimeCentiHours: 0, overtimeCents: 0, tenHourDays: [], tenHourCents: 0 };

  if (!config[store ?? '']) flags.push({ severity: 'important', code: 'labor_no_list', store,
    message: `${label}: no cash/payroll list for this store. Every employee below needs confirming.` });

  const flatSeen = new Set<FlatManager>();
  for (const e of p.employees) {
    if ((cfg.exclude ?? []).some((x) => sameName(x, e.name) || (tokens(e.name).length >= 2 && tokens(e.name).every((t) => tokens(x).includes(t))))) continue;
    const flat = find(cfg.flatManagers, e.name);
    if (flat) { flatSeen.add(flat); continue; }
    const person = find(cfg.employees, e.name);
    if (person) {
      const h = hourly(e, person.type, person.rateCents, !!person.otAtStraightRate, tenHourRule);
      lines.push({ name: e.name, kind: person.type, matchedAs: person.name === e.name ? undefined : person.name, ...h });
      continue;
    }
    // Not on the list: show what they would cost and ask.
    const fbType = cfg.fallback?.type ?? 'payroll';
    const rate = cfg.fallback?.rateCents ?? (e.shifts.find((s) => !s.overtime && s.rateCents > 0)?.rateCents ?? 0);
    const h = hourly(e, fbType, rate, false, tenHourRule);
    lines.push({ name: e.name, kind: 'unknown', ...h });
    toConfirm.push(e.name);
    const like = lookAlikes(e.name, cfg);
    flags.push({ severity: 'important', code: 'labor_unknown_employee', store,
      message: `${label}: "${e.name}" (${(h.centiHours / 100).toFixed(2)} hours) is not on the list. Possible pay ${formatCents(h.costCents)} as ${fbType} at ${rate ? formatCents(rate) : 'no rate'}/hour.${like.length ? ` Is this ${like.join(' or ')}?` : ''} Please confirm.` });
  }
  for (const m of cfg.flatManagers ?? []) {
    lines.push({ name: m.name, kind: 'flat', ...zero, costCents: m.weeklyCents });
  }
  const extraCents = cfg.extra?.cents ?? 0;

  for (const l of lines.filter((x) => x.tenHourDays.length && x.kind !== 'unknown')) {
    flags.push({ severity: 'info', code: 'labor_extra_hour', store,
      message: `${label}: ${l.name} worked over 10 hours on ${l.tenHourDays.map(shortDate).join(', ')}. Added ${formatCents(l.tenHourCents)} (1 hour per day).` });
  }
  for (const l of lines.filter((x) => x.overtimeCentiHours > 0 && x.kind !== 'unknown')) {
    flags.push({ severity: 'info', code: 'labor_overtime', store,
      message: `${label}: ${l.name} has ${(l.overtimeCentiHours / 100).toFixed(2)} overtime hours, ${formatCents(l.overtimeCents)}.` });
  }
  const laborCents = sumCents(lines.map((l) => l.costCents)) + extraCents;
  return { store, laborCents, extraCents, lines, toConfirm, flags };
}

/** One line per person, for the report detail. */
export function laborDetail(l: PayrollLabor, extraLabel = 'Extra'): string[] {
  const out = l.lines.map((x) => {
    const h = (x.centiHours / 100).toFixed(2);
    const parts = x.kind === 'flat' ? ['flat weekly pay'] : [`${h} h x ${formatCents(x.rateCents)}`,
      ...(x.overtimeCentiHours ? [`OT ${(x.overtimeCentiHours / 100).toFixed(2)} h ${formatCents(x.overtimeCents)}`] : []),
      ...(x.tenHourDays.length ? [`10-hour ${formatCents(x.tenHourCents)}`] : [])];
    return `${x.name} (${x.kind === 'unknown' ? 'NOT ON LIST' : x.kind}): ${formatCents(x.costCents)}  [${parts.join(', ')}]`;
  });
  if (l.extraCents) out.push(`${extraLabel}: ${formatCents(l.extraCents)}`);
  out.push(`Total: ${formatCents(l.laborCents)}`);
  return out;
}
