// Checks on the two POS reports.
// Focus (Cold Stone): net cash math, paid-out categories, cash deposit entered and over/short, Wetzel's items
//   rung on the Cold Stone POS, refunds, negative sales.
// Toast (Wetzel's): payments add up, unpaid orders, cash deposit entered and over/short, voids.

import { type Cents, formatCents, sumCents } from './money.ts';
import type { ISODate } from './dates.ts';
import { dayList } from './daily-channels.ts';
import { eachDay } from './dates.ts';
import type { Flag } from './flags.ts';
import type { FocusDaily } from './parsers/focus-daily.ts';
import type { ToastSummary } from './parsers/toast-summary.ts';

const period = (from: ISODate, to: ISODate) => dayList(eachDay(from, to));

/** Paid-out categories that count as food cost (the weekly report's "Food cost cash" line). */
export const FOOD_PAIDOUT_CATEGORIES = ['Groceries', 'Pickup Cash'];

export function focusFoodPaidOutCents(f: FocusDaily, categories = FOOD_PAIDOUT_CATEGORIES): Cents {
  return sumCents(Object.entries(f.paidOutsByCategory).filter(([k]) => categories.includes(k)).map(([, v]) => v));
}

export function checkFocusDaily(f: FocusDaily, toleranceCents: Cents = 100): Flag[] {
  const store = f.store ?? '?';
  const where = `${store}, Focus ${period(f.from, f.to)}`;
  const flags: Flag[] = [];
  if (f.netSalesCents < 0) flags.push({ severity: 'urgent', code: 'pos_negative_sales', store, message: `${where}: net sales are negative (${formatCents(f.netSalesCents)}).` });
  else if (f.netSalesCents === 0) flags.push({ severity: 'important', code: 'pos_zero_sales', store, message: `${where}: $0.00 net sales.` });

  const netCash = f.grossCashCents + f.paidOutsCents + f.tipsPaidOutCents + f.ccTipFeeCents;
  if (Math.abs(netCash - f.netCashCents) > 1) flags.push({ severity: 'important', code: 'pos_cash_math', store,
    message: `${where}: gross cash ${formatCents(f.grossCashCents)} minus paid-outs and tips is ${formatCents(netCash)}, but Net Cash shows ${formatCents(f.netCashCents)}.` });

  const categories = sumCents(Object.values(f.paidOutsByCategory));
  if (Object.keys(f.paidOutsByCategory).length && categories !== -f.paidOutsCents) flags.push({ severity: 'important', code: 'pos_paidout_categories', store,
    message: `${where}: paid-out categories add up to ${formatCents(categories)} but total paid-outs are ${formatCents(-f.paidOutsCents)}.` });

  if (f.cashDepositCents === undefined) {
    flags.push({ severity: 'important', code: 'pos_deposit_not_entered', store,
      message: `${where}: the cash deposit isn't entered in Focus, so Over/Short shows ${formatCents(f.overShortCents ?? -f.netCashCents)}. Expected deposit (net cash) is ${formatCents(f.netCashCents)}.` });
  } else if (f.overShortCents !== undefined && Math.abs(f.overShortCents) > toleranceCents) {
    flags.push({ severity: 'urgent', code: 'pos_over_short', store,
      message: `${where}: cash is ${f.overShortCents < 0 ? 'short' : 'over'} ${formatCents(Math.abs(f.overShortCents))} (deposit ${formatCents(f.cashDepositCents)}, net cash ${formatCents(f.netCashCents)}).` });
  }

  const wp = sumCents(Object.entries(f.categories).filter(([k]) => /^WP\b|^WP-/i.test(k)).map(([, v]) => v));
  if (wp) flags.push({ severity: 'info', code: 'pos_wp_in_focus', store,
    message: `${where}: ${formatCents(wp)} of Wetzel's items were rung on the Cold Stone POS (Focus). This is why Focus "myFocus" and "Cold Stone" totals can differ.` });
  if (f.refundsCents) flags.push({ severity: 'important', code: 'pos_refunds', store, message: `${where}: ${formatCents(Math.abs(f.refundsCents))} in refunds.` });
  return flags;
}

export function checkToastSummary(t: ToastSummary, toleranceCents: Cents = 100): Flag[] {
  const store = t.store ?? '?';
  const where = `${store}, Toast ${period(t.from, t.to)}`;
  const flags: Flag[] = [];
  if (t.netSalesCents < 0) flags.push({ severity: 'urgent', code: 'pos_negative_sales', store, message: `${where}: net sales are negative (${formatCents(t.netSalesCents)}).` });
  else if (t.netSalesCents === 0) flags.push({ severity: 'important', code: 'pos_zero_sales', store, message: `${where}: $0.00 net sales.` });

  const expectedPayments = t.netSalesCents + t.taxCents - t.unpaidCents + t.deferredCents + t.deferredTaxCents;
  if (Math.abs(expectedPayments - t.paymentsTotalCents) > toleranceCents) flags.push({ severity: 'important', code: 'pos_payments_math', store,
    message: `${where}: net sales + tax − unpaid = ${formatCents(expectedPayments)}, but payments total ${formatCents(t.paymentsTotalCents)}.` });
  if (t.unpaidCents > 0) flags.push({ severity: 'important', code: 'pos_unpaid_orders', store,
    message: `${where}: ${formatCents(t.unpaidCents)} in unpaid orders. Close or void them.` });
  if (t.expectedDepositCents && t.actualDepositCents === undefined) {
    flags.push({ severity: 'important', code: 'pos_deposit_not_entered', store,
      message: `${where}: expected cash deposit is ${formatCents(t.expectedDepositCents)}, but no actual deposit is entered in Toast.` });
  } else if (t.expectedDepositCents !== undefined && t.actualDepositCents !== undefined && Math.abs(t.actualDepositCents - t.expectedDepositCents) > toleranceCents) {
    const gap = t.actualDepositCents - t.expectedDepositCents;
    flags.push({ severity: 'urgent', code: 'pos_over_short', store,
      message: `${where}: cash deposit is ${gap < 0 ? 'short' : 'over'} ${formatCents(Math.abs(gap))} (expected ${formatCents(t.expectedDepositCents)}, deposited ${formatCents(t.actualDepositCents)}).` });
  }
  if (t.cashOverShortCents && Math.abs(t.cashOverShortCents) > toleranceCents) flags.push({ severity: 'urgent', code: 'pos_drawer_over_short', store,
    message: `${where}: register closeout is ${t.cashOverShortCents < 0 ? 'short' : 'over'} ${formatCents(Math.abs(t.cashOverShortCents))}.` });
  if (t.voids.orders) flags.push({ severity: 'info', code: 'pos_voids', store,
    message: `${where}: ${t.voids.orders} voided orders (${formatCents(t.voids.cents)}).` });
  return flags;
}

/** The two POS reports for a store should cover the same dates. */
export function checkPosPeriods(f: FocusDaily | undefined, t: ToastSummary | undefined): Flag[] {
  if (!f || !t || f.store !== t.store || (f.from === t.from && f.to === t.to)) return [];
  return [{ severity: 'important', code: 'pos_period_mismatch', store: f.store,
    message: `${f.store}: Focus report covers ${period(f.from, f.to)} but Toast covers ${period(t.from, t.to)}. Run both for the same dates.` }];
}
