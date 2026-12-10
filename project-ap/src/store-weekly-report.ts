// Store weekly report in Fahad's format (e.g. "Week#49 (11/30/2026 to 12/06/26) Store: Bartow").
//
// Two brands share a store:
//   CSC (Cold Stone)      sales from Focus,  food cost = cash paid-outs + Peanuts + Sygma
//   WP  (Wetzel's Pretzels) sales from Toast, food cost = PFG
//   Food cost % = food cost / net sales x 100, per brand and in total. Labor % = labor / total net sales.
//
// Rule (Fahad): everything paid on a food invoice is food cost. Use each invoice's full total,
// including sales tax, fuel surcharges, deposits and minimum-order fees.

import { type Cents, formatCents } from './money.ts';

export interface StoreWeekInput {
  /** ISO week number; 0 for a period that isn't one Monday–Sunday week (printed as "Period"). */
  week: number;
  /** Shown as written, e.g. "11/30/2026" and "12/06/26". */
  fromLabel: string;
  toLabel: string;
  store: string;
  sales: { focusCents: Cents; toastCents: Cents };
  lastYear: { focusCents: Cents; toastCents: Cents };
  foodCost: {
    /** Cash paid-outs for food (from paid-out vouchers). */
    cashCents: Cents;
    peanutsCents: Cents;
    /** Sygma invoices, full total: items + sales tax + fuel surcharge. */
    sygmaCents: Cents;
    /** PFG invoices, full total: items + tax + deposits + fuel + minimum-order fees. */
    pfgCents: Cents;
  };
  /** Total labor, including the Extra line when there is one. */
  laborCents: Cents;
  /** The store's "Extra" labor line (part of laborCents). Labor % is also shown without it. */
  laborExtraCents?: Cents;
}

export interface StoreWeekResult {
  netSalesCents: Cents;
  lastYearNetSalesCents: Cents;
  diffCents: Cents;
  /** null when last year was $0 (shown as N/A). */
  diffPct: number | null;
  cscFoodCostCents: Cents;
  cscFoodCostPct: number | null;
  wpFoodCostPct: number | null;
  totalFoodCostCents: Cents;
  foodCostPct: number | null;
  laborPct: number | null;
  /** Labor % without the Extra line; null when there is no Extra. */
  laborPctWithoutExtra?: number | null;
}

/** Percent rounded to 2 decimals; null when dividing by zero. */
export function pct(part: Cents, whole: Cents): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10000) / 100;
}

export function calcStoreWeek(i: StoreWeekInput): StoreWeekResult {
  const netSalesCents = i.sales.focusCents + i.sales.toastCents;
  const lastYearNetSalesCents = i.lastYear.focusCents + i.lastYear.toastCents;
  const cscFoodCostCents = i.foodCost.cashCents + i.foodCost.peanutsCents + i.foodCost.sygmaCents;
  const totalFoodCostCents = cscFoodCostCents + i.foodCost.pfgCents;
  return {
    netSalesCents,
    lastYearNetSalesCents,
    diffCents: netSalesCents - lastYearNetSalesCents,
    diffPct: pct(netSalesCents - lastYearNetSalesCents, lastYearNetSalesCents),
    cscFoodCostCents,
    cscFoodCostPct: pct(cscFoodCostCents, i.sales.focusCents),
    wpFoodCostPct: pct(i.foodCost.pfgCents, i.sales.toastCents),
    totalFoodCostCents,
    foodCostPct: pct(totalFoodCostCents, netSalesCents),
    laborPct: pct(i.laborCents, netSalesCents),
    ...(i.laborExtraCents ? { laborPctWithoutExtra: pct(i.laborCents - i.laborExtraCents, netSalesCents) } : {}),
  };
}

const p = (v: number | null) => (v === null ? 'N/A' : `${v.toFixed(2)}%`);
const signed = (c: Cents) => (c >= 0 ? `+${formatCents(c)}` : formatCents(c));

/** The report as text, ready to paste or send. */
export function formatStoreWeek(i: StoreWeekInput, r: StoreWeekResult = calcStoreWeek(i)): string {
  const unit = i.week > 0 ? 'week' : 'period';
  return [
    `${i.week > 0 ? `Week#${i.week}` : 'Period'} (${i.fromLabel} to ${i.toLabel}) Store: ${i.store}`,
    '',
    `This ${unit}'s Net sales: ${formatCents(r.netSalesCents)}`,
    `* Focus: ${formatCents(i.sales.focusCents)}`,
    `* Toast: ${formatCents(i.sales.toastCents)}`,
    '',
    `LY same ${unit} Net Sales: ${formatCents(r.lastYearNetSalesCents)}`,
    `* Focus: ${formatCents(i.lastYear.focusCents)}`,
    `* Toast: ${formatCents(i.lastYear.toastCents)}`,
    '',
    `Diff in $: ${signed(r.diffCents)}`,
    `Diff in %: ${r.diffPct === null ? 'N/A' : `${r.diffPct >= 0 ? '+' : ''}${p(r.diffPct)}`}`,
    '',
    `Food cost cash: ${formatCents(i.foodCost.cashCents)}`,
    `Food cost Peanuts: ${formatCents(i.foodCost.peanutsCents)}`,
    `Food cost sygma: ${formatCents(i.foodCost.sygmaCents)}`,
    `Total CSC Food Cost: ${formatCents(r.cscFoodCostCents)}`,
    `CSC Food Cost %: ${p(r.cscFoodCostPct)}`,
    '',
    `Food cost PFG: ${formatCents(i.foodCost.pfgCents)}`,
    `WP Food Cost %: ${p(r.wpFoodCostPct)}`,
    '',
    `Total Food Cost: ${formatCents(r.totalFoodCostCents)}`,
    `Food cost %: ${p(r.foodCostPct)}`,
    '',
    `Labor cost: ${formatCents(i.laborCents)}`,
    `Labor cost %: ${p(r.laborPct)}`,
    ...(i.laborExtraCents ? [
      `Labor cost without Extra: ${formatCents(i.laborCents - i.laborExtraCents)}`,
      `Labor cost % without Extra: ${p(r.laborPctWithoutExtra ?? null)}`,
    ] : []),
  ].join('\n');
}
