// AP memory: keeps each store's weekly results so AP can compare weeks and spot trends.
// Stored as one JSON file for now (Firebase later, when AP joins the Ops platform).
// Saving the same store and period again replaces the old entry, so re-running a week is safe.

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Cents } from './money.ts';
import { formatCents } from './money.ts';
import { type ISODate, addDays, shortDate } from './dates.ts';
import type { Flag, Severity } from './flags.ts';
import type { StoreWeekInput, StoreWeekResult } from './store-weekly-report.ts';

export interface WeekRecord {
  store: string;
  from: ISODate;
  to: ISODate;
  savedAt: string;
  netSalesCents: Cents;
  focusCents: Cents;
  toastCents: Cents;
  totalFoodCostCents: Cents;
  laborCents: Cents;
  foodCostPct: number | null;
  cscFoodCostPct: number | null;
  wpFoodCostPct: number | null;
  laborPct: number | null;
  /** Numbers that were missing when this week was saved. Trends skip them. */
  missing: string[];
  flags: { code: string; severity: Severity }[];
}

export interface Memory {
  version: 1;
  weeks: WeekRecord[];
}

export const emptyMemory = (): Memory => ({ version: 1, weeks: [] });

export async function loadMemory(file: string): Promise<Memory> {
  try {
    const m = JSON.parse(await readFile(file, 'utf8')) as Memory;
    if (m.version !== 1 || !Array.isArray(m.weeks)) throw new Error(`AP memory file ${file} has an unknown format.`);
    return m;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return emptyMemory();
    throw e;
  }
}

/** Writes to a temp file first, then renames, so a crash never leaves a half-written memory file. */
export async function saveMemory(file: string, m: Memory): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(m, null, 2) + '\n');
  await rename(`${file}.tmp`, file);
}

export function weekRecord(store: string, from: ISODate, to: ISODate, input: StoreWeekInput, result: StoreWeekResult,
  missing: string[], flags: Flag[], savedAt = new Date().toISOString()): WeekRecord {
  return {
    store, from, to, savedAt,
    netSalesCents: result.netSalesCents, focusCents: input.sales.focusCents, toastCents: input.sales.toastCents,
    totalFoodCostCents: result.totalFoodCostCents, laborCents: input.laborCents,
    foodCostPct: result.foodCostPct, cscFoodCostPct: result.cscFoodCostPct, wpFoodCostPct: result.wpFoodCostPct, laborPct: result.laborPct,
    missing: [...missing],
    flags: flags.filter((f) => f.store === store).map((f) => ({ code: f.code, severity: f.severity })),
  };
}

/** Adds the week, replacing an earlier save of the same store and period. */
export function remember(m: Memory, r: WeekRecord): Memory {
  const weeks = m.weeks.filter((w) => !(w.store === r.store && w.from === r.from && w.to === r.to));
  weeks.push(r);
  weeks.sort((a, b) => a.store.localeCompare(b.store) || a.from.localeCompare(b.from));
  return { ...m, weeks };
}

/** Earlier 7-day weeks for the store, newest first. */
export function priorWeeks(m: Memory, store: string, before: ISODate, count = 4): WeekRecord[] {
  return m.weeks.filter((w) => w.store === store && w.to < before && w.from === addDays(w.to, -6))
    .sort((a, b) => b.from.localeCompare(a.from)).slice(0, count);
}

export interface TrendOptions {
  /** Net sales this far below the recent average are flagged. */
  salesDropPct?: number;
  /** Food cost % or labor % this many points above the recent average are flagged. */
  costRisePoints?: number;
  /** A flag seen in this many of the recent weeks (this one included) is called out as repeating. */
  repeatWeeks?: number;
  history?: number;
}

const has = (w: WeekRecord, label: string) => !w.missing.some((x) => x.startsWith(label));
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Compares a week with the store's recent weeks. Only complete numbers are compared. */
export function weekTrends(m: Memory, r: WeekRecord, o: TrendOptions = {}): Flag[] {
  const { salesDropPct = 15, costRisePoints = 3, repeatWeeks = 3, history = 4 } = o;
  const prior = priorWeeks(m, r.store, r.from, history);
  const flags: Flag[] = [];
  if (prior.length === 0) return flags;
  const label = `${r.store}, ${shortDate(r.from)}–${shortDate(r.to)}`;
  const basis = `the last ${prior.length === 1 ? 'week' : `${prior.length} weeks' average`}`;

  const salesOk = (w: WeekRecord) => has(w, 'Focus net sales') && has(w, 'Toast net sales');
  const salesPrior = prior.filter(salesOk).map((w) => w.netSalesCents);
  if (salesOk(r) && salesPrior.length) {
    const a = avg(salesPrior);
    const dropPct = a > 0 ? ((a - r.netSalesCents) / a) * 100 : 0;
    if (dropPct >= salesDropPct)
      flags.push({ severity: 'important', code: 'trend_sales_drop', store: r.store,
        message: `${label}: net sales ${formatCents(r.netSalesCents)} are ${round1(dropPct)}% below ${basis} (${formatCents(Math.round(a))}).` });
  }

  const cost = (key: 'foodCostPct' | 'laborPct', name: string, needs: string[], code: string) => {
    const ok = (w: WeekRecord) => w[key] !== null && needs.every((n) => has(w, n));
    const xs = prior.filter(ok).map((w) => w[key] as number);
    if (!ok(r) || !xs.length) return;
    const a = avg(xs);
    const rise = (r[key] as number) - a;
    if (rise >= costRisePoints)
      flags.push({ severity: 'important', code, store: r.store,
        message: `${label}: ${name} is ${r[key]}%, up ${round1(rise)} points from ${basis} (${round1(a)}%).` });
  };
  cost('foodCostPct', 'food cost', ['Focus net sales', 'Toast net sales', 'Cash paid-outs', 'Sygma', 'PFG'], 'trend_food_cost_up');
  cost('laborPct', 'labor cost', ['Focus net sales', 'Toast net sales', 'Labor cost'], 'trend_labor_up');

  const recent = [r, ...prior.slice(0, repeatWeeks - 1)];
  if (recent.length >= repeatWeeks) {
    const codes = new Set(r.flags.filter((f) => f.severity !== 'info').map((f) => f.code));
    for (const code of codes) {
      if (recent.every((w) => w.flags.some((f) => f.code === code)))
        flags.push({ severity: 'important', code: 'trend_repeat_flag', store: r.store,
          message: `${label}: "${code}" has come up ${repeatWeeks} weeks in a row. This needs a fix, not just a check.` });
    }
  }
  return flags;
}
