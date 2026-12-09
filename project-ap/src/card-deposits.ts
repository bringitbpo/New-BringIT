// Card deposit check (Shift4): every business day should have a card batch, each batch should reach the bank
// within a few days, and (when POS card sales are given) each batch should match that day's card sales.

import { type Cents, formatCents, sumCents } from './money.ts';
import { type ISODate, addDays, daysBetween, eachDay, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';
import type { CardDeposit } from './parsers/shift4.ts';

export interface PosCardSales { date: ISODate; cents: Cents }

export interface CardCheckOptions {
  toleranceCents?: Cents;
  /** Flag deposits that take longer than this many days to reach the bank. Default 3. */
  maxDepositDays?: number;
}

export interface CardCheckResult {
  store: string;
  depositedCents: Cents;
  batches: number;
  flags: Flag[];
}

/** A missing day is often settled after midnight and lands on the next day's batch date. Say so when it looks like that. */
function missingBatchFlag(store: string, day: ISODate, byDay: Map<ISODate, CardDeposit[]>): Flag {
  const next = addDays(day, 1);
  const nextBatches = byDay.get(next) ?? [];
  const others = [...byDay.entries()].filter(([d]) => d !== next).map(([, b]) => sumCents(b.map((x) => x.cents)));
  const typical = others.length ? sumCents(others) / others.length : 0;
  const nextTotal = sumCents(nextBatches.map((x) => x.cents));
  if (nextBatches.length >= 2) return { severity: 'info', code: 'card_batch_late', store,
    message: `${store}, ${shortDate(day)}: no card batch, but ${shortDate(next)} has ${nextBatches.length}. ${shortDate(day)}'s batch was probably settled after midnight. Confirm.` };
  if (typical > 0 && nextTotal > typical * 1.6) return { severity: 'important', code: 'card_batch_combined', store,
    message: `${store}, ${shortDate(day)}: no card batch, and ${shortDate(next)}'s batch (${formatCents(nextTotal)}) is about ${Math.round(nextTotal / typical)}x a normal day. ${shortDate(day)} was probably included in it. Confirm the batch was closed.` };
  return { severity: 'important', code: 'card_batch_missing', store,
    message: `${store}, ${shortDate(day)}: no Shift4 card batch, though the days around it have one. Check if the batch was settled.` };
}

export function checkCardDeposits(store: string, from: ISODate, to: ISODate, deposits: CardDeposit[],
  posCardSales: PosCardSales[] = [], options: CardCheckOptions = {}): CardCheckResult {
  const tol = options.toleranceCents ?? 100;
  const maxDays = options.maxDepositDays ?? 3;
  const mine = deposits.filter((d) => d.store === store && d.batchDate >= from && d.batchDate <= to);
  const flags: Flag[] = [];
  const byDay = new Map<ISODate, CardDeposit[]>();
  for (const d of mine) byDay.set(d.batchDate, [...(byDay.get(d.batchDate) ?? []), d]);

  const days = eachDay(from, to);
  const covered = [...byDay.keys()].sort();
  const first = covered[0];
  const last = covered.at(-1);
  const notInReport: ISODate[] = [];
  for (const day of days) {
    if (byDay.has(day)) continue;
    if (first && last && day > first && day < last) flags.push(missingBatchFlag(store, day, byDay));
    else notInReport.push(day);
  }
  if (notInReport.length && mine.length) {
    flags.push({ severity: 'info', code: 'card_report_partial', store,
      message: `${store}: Shift4 report doesn't cover ${notInReport.map(shortDate).join(', ')}. Send the full week's deposit report.` });
  } else if (!mine.length) {
    flags.push({ severity: 'important', code: 'card_report_missing', store,
      message: `${store}: no Shift4 card deposits for ${shortDate(from)} to ${shortDate(to)}.` });
  }

  const refs = new Set<string>();
  for (const d of mine) {
    if (refs.has(d.reference)) flags.push({ severity: 'important', code: 'card_duplicate', store,
      message: `${store}: Shift4 reference ${d.reference} appears twice.` });
    refs.add(d.reference);
    const wait = daysBetween(d.batchDate, d.depositDate);
    if (wait > maxDays) flags.push({ severity: 'important', code: 'card_deposit_slow', store,
      message: `${store}: card batch of ${shortDate(d.batchDate)} (${formatCents(d.cents)}) took ${wait} days to deposit (${shortDate(d.depositDate)}).` });
  }

  for (const pos of posCardSales) {
    const got = sumCents((byDay.get(pos.date) ?? []).map((d) => d.cents));
    const gap = pos.cents - got;
    if (byDay.has(pos.date) && Math.abs(gap) > tol) {
      flags.push({ severity: 'urgent', code: 'card_mismatch', store,
        message: `${store}, ${shortDate(pos.date)}: POS card sales ${formatCents(pos.cents)} but Shift4 batch ${formatCents(got)} (${gap > 0 ? 'short' : 'over'} ${formatCents(Math.abs(gap))}).` });
    }
  }
  return { store, depositedCents: sumCents(mine.map((d) => d.cents)), batches: mine.length, flags };
}
