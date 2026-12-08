// Cash reconciliation: every dollar of cash sales must be deposited or covered by a paid-out receipt.
//
//   Expected deposit = cash sales - paid-outs
//   Deposit gap      = expected deposit - actual deposit   (positive = short)
//   Receipt gap      = paid-out - receipts                 (positive = money with no receipt)
//
// A deposit slip can cover several days (a date range). Each slip is checked against the cash sales
// and paid-outs in its own range. Days with cash sales that no slip covers are flagged.
// Numbers read by AI from photos are only used after an agent confirms them.

import { type Cents, formatCents, sumCents } from './money.ts';
import { type ISODate, eachDay, inRange, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';

export interface CashSale {
  date: ISODate;
  cents: Cents;
}

export interface Receipt {
  id: string;
  cents: Cents;
  vendor?: string;
  /** false while an AI-read value waits for an agent to confirm it. */
  confirmed: boolean;
}

export interface PaidOut {
  id: string;
  date: ISODate;
  cents: Cents;
  reason?: string;
  receipts: Receipt[];
}

export interface DepositSlip {
  id: string;
  /** First and last business day of cash this deposit covers. One day: from === to. */
  from: ISODate;
  to: ISODate;
  cents: Cents;
  confirmed: boolean;
}

export interface CashInput {
  store: string;
  /** The period being reconciled, e.g. one week. */
  from: ISODate;
  to: ISODate;
  cashSales: CashSale[];
  paidOuts: PaidOut[];
  deposits: DepositSlip[];
}

export interface CashOptions {
  /** Differences at or below this are ignored. Default $1.00. */
  toleranceCents?: Cents;
}

export interface DepositCheck {
  depositId: string;
  from: ISODate;
  to: ISODate;
  cashSalesCents: Cents;
  paidOutCents: Cents;
  expectedCents: Cents;
  depositedCents: Cents;
  /** Positive = deposit short, negative = deposit over. */
  gapCents: Cents;
}

export interface PaidOutCheck {
  paidOutId: string;
  date: ISODate;
  paidOutCents: Cents;
  receiptCents: Cents;
  /** Positive = money with no receipt, negative = receipts exceed the paid-out. */
  gapCents: Cents;
}

export interface CashResult {
  store: string;
  from: ISODate;
  to: ISODate;
  /** 'needs_confirmation' = some photo values are not confirmed yet; totals are not final. */
  status: 'complete' | 'needs_confirmation';
  cashSalesCents: Cents;
  paidOutCents: Cents;
  receiptCents: Cents;
  expectedDepositCents: Cents;
  depositedCents: Cents;
  depositGapCents: Cents;
  deposits: DepositCheck[];
  paidOuts: PaidOutCheck[];
  flags: Flag[];
}

function rangeLabel(from: ISODate, to: ISODate): string {
  if (from === to) return shortDate(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${shortDate(from)}–${Number(to.slice(8, 10))}`;
  return `${shortDate(from)}–${shortDate(to)}`;
}

export function reconcileCash(input: CashInput, options: CashOptions = {}): CashResult {
  const tol = options.toleranceCents ?? 100;
  const { store, from, to } = input;
  const flags: Flag[] = [];
  const where = (a: ISODate, b: ISODate) => `${store}, ${rangeLabel(a, b)}`;

  const sales = input.cashSales.filter((s) => inRange(s.date, from, to));
  const paidOuts = input.paidOuts.filter((p) => inRange(p.date, from, to));
  const deposits = input.deposits.filter((d) => d.to >= from && d.from <= to);

  // 1. Anything still waiting for an agent blocks a final answer.
  const unconfirmed = [
    ...deposits.filter((d) => !d.confirmed).map((d) => `deposit slip ${d.id}`),
    ...paidOuts.flatMap((p) => p.receipts.filter((r) => !r.confirmed).map((r) => `receipt ${r.id}`)),
  ];
  for (const item of unconfirmed) {
    flags.push({
      severity: 'important',
      code: 'needs_confirmation',
      store,
      message: `${where(from, to)}: ${item} needs an agent to confirm the amount.`,
    });
  }

  // 2. Bad deposit ranges.
  for (const d of deposits) {
    if (d.from > d.to) {
      flags.push({ severity: 'important', code: 'deposit_range_invalid', store,
        message: `${store}: deposit slip ${d.id} has its start date after its end date.` });
    } else if (d.from < from || d.to > to) {
      flags.push({ severity: 'info', code: 'deposit_range_outside', store,
        message: `${store}: deposit slip ${d.id} (${rangeLabel(d.from, d.to)}) runs outside ${rangeLabel(from, to)}. Widen the period to check it fully.` });
    }
  }

  // 3. Each deposit against the sales and paid-outs in its own range.
  const coverage = new Map<ISODate, string[]>();
  const depositChecks: DepositCheck[] = deposits.map((d) => {
    for (const day of eachDay(d.from, d.to)) coverage.set(day, [...(coverage.get(day) ?? []), d.id]);
    const cashSalesCents = sumCents(sales.filter((s) => inRange(s.date, d.from, d.to)).map((s) => s.cents));
    const paidOutCents = sumCents(paidOuts.filter((p) => inRange(p.date, d.from, d.to)).map((p) => p.cents));
    const expectedCents = cashSalesCents - paidOutCents;
    return { depositId: d.id, from: d.from, to: d.to, cashSalesCents, paidOutCents, expectedCents,
      depositedCents: d.cents, gapCents: expectedCents - d.cents };
  });

  // 4. Days with cash sales but no deposit slip, and days claimed by two slips.
  const salesDays = [...new Set(sales.filter((s) => s.cents !== 0).map((s) => s.date))].sort();
  for (const day of salesDays) {
    const slips = coverage.get(day) ?? [];
    if (slips.length === 0) {
      flags.push({ severity: 'important', code: 'deposit_slip_missing', store,
        message: `${where(day, day)}: cash sales recorded but no deposit slip covers this day.` });
    } else if (slips.length > 1) {
      flags.push({ severity: 'important', code: 'deposit_overlap', store,
        message: `${where(day, day)}: covered by more than one deposit slip (${slips.join(', ')}). Check the date ranges.` });
    }
  }

  // 5. Paid-outs against their receipts (confirmed receipts only).
  const paidOutChecks: PaidOutCheck[] = paidOuts.map((p) => {
    const receiptCents = sumCents(p.receipts.filter((r) => r.confirmed).map((r) => r.cents));
    return { paidOutId: p.id, date: p.date, paidOutCents: p.cents, receiptCents, gapCents: p.cents - receiptCents };
  });

  const ready = unconfirmed.length === 0;
  if (ready) {
    for (const c of depositChecks) {
      if (c.gapCents > tol) {
        flags.push({ severity: 'urgent', code: 'deposit_short', store,
          message: `${where(c.from, c.to)}: deposit is ${formatCents(c.gapCents)} short (expected ${formatCents(c.expectedCents)}, deposited ${formatCents(c.depositedCents)}).` });
      } else if (c.gapCents < -tol) {
        flags.push({ severity: 'important', code: 'deposit_over', store,
          message: `${where(c.from, c.to)}: deposit is ${formatCents(-c.gapCents)} more than expected (expected ${formatCents(c.expectedCents)}, deposited ${formatCents(c.depositedCents)}).` });
      }
    }
    for (const c of paidOutChecks) {
      const p = paidOuts.find((x) => x.id === c.paidOutId)!;
      if (p.receipts.length === 0) {
        flags.push({ severity: 'important', code: 'receipt_missing', store,
          message: `${where(c.date, c.date)}: paid-out of ${formatCents(c.paidOutCents)}${p.reason ? ` (${p.reason})` : ''} has no receipt.` });
      } else if (c.gapCents > tol) {
        flags.push({ severity: 'important', code: 'receipt_short', store,
          message: `${where(c.date, c.date)}: paid-out has ${formatCents(c.gapCents)} with no receipt (paid out ${formatCents(c.paidOutCents)}, receipts ${formatCents(c.receiptCents)}).` });
      } else if (c.gapCents < -tol) {
        flags.push({ severity: 'info', code: 'receipt_over', store,
          message: `${where(c.date, c.date)}: receipts (${formatCents(c.receiptCents)}) are more than the paid-out (${formatCents(c.paidOutCents)}).` });
      }
    }
  }

  const cashSalesCents = sumCents(sales.map((s) => s.cents));
  const paidOutCents = sumCents(paidOuts.map((p) => p.cents));
  const expectedDepositCents = cashSalesCents - paidOutCents;
  const depositedCents = sumCents(deposits.map((d) => d.cents));

  return {
    store, from, to,
    status: ready ? 'complete' : 'needs_confirmation',
    cashSalesCents, paidOutCents,
    receiptCents: sumCents(paidOutChecks.map((c) => c.receiptCents)),
    expectedDepositCents, depositedCents,
    depositGapCents: expectedDepositCents - depositedCents,
    deposits: depositChecks,
    paidOuts: paidOutChecks,
    flags,
  };
}
