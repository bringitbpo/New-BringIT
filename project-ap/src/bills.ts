// Bill reminders: remind before each recurring bill is due, and flag bills that look unpaid.

import { type Cents, formatCents } from './money.ts';
import { type ISODate, addDays, daysBetween, makeDate, parseDate, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';

export type Frequency = 'weekly' | 'monthly' | 'yearly';

export interface Bill {
  id: string;
  name: string;
  frequency: Frequency;
  /** weekly: 0 = Sunday ... 6 = Saturday. monthly/yearly: day of month (31 = last day in short months). */
  dueDay: number;
  /** yearly only: 1-12. */
  dueMonth?: number;
  /** Fixed amount. Leave out for bills that change (utilities). */
  amountCents?: Cents;
  /** For changing bills: last amount, shown as an estimate. */
  lastAmountCents?: Cents;
  /** Days before the due date to remind. Default [4, 2]. */
  remindDaysBefore?: number[];
  store?: string;
  /** Date AP started tracking this bill. Due dates before it are never flagged as unpaid. */
  trackFrom?: ISODate;
}

export interface Payment {
  billId: string;
  date: ISODate;
  cents: Cents;
}

/** First due date on or after `date`. */
export function nextDueDate(bill: Bill, date: ISODate): ISODate {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  if (bill.frequency === 'weekly') {
    const weekday = new Date(parseDate(date)).getUTCDay();
    return addDays(date, (bill.dueDay - weekday + 7) % 7);
  }
  if (bill.frequency === 'monthly') {
    const thisMonth = makeDate(y, m, bill.dueDay);
    return thisMonth >= date ? thisMonth : makeDate(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, bill.dueDay);
  }
  const month = bill.dueMonth ?? 1;
  const thisYear = makeDate(y, month, bill.dueDay);
  return thisYear >= date ? thisYear : makeDate(y + 1, month, bill.dueDay);
}

/** Last due date strictly before `date`. */
export function previousDueDate(bill: Bill, date: ISODate): ISODate {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  if (bill.frequency === 'weekly') {
    const weekday = new Date(parseDate(date)).getUTCDay();
    return addDays(date, -(((weekday - bill.dueDay + 7) % 7) || 7));
  }
  if (bill.frequency === 'monthly') {
    const thisMonth = makeDate(y, m, bill.dueDay);
    return thisMonth < date ? thisMonth : makeDate(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1, bill.dueDay);
  }
  const month = bill.dueMonth ?? 1;
  const thisYear = makeDate(y, month, bill.dueDay);
  return thisYear < date ? thisYear : makeDate(y - 1, month, bill.dueDay);
}

/** A payment counts for a due date if it falls after the previous due date and up to `graceDays` after this one. */
function isPaid(bill: Bill, due: ISODate, payments: Payment[], graceDays: number): Payment | undefined {
  const windowStart = previousDueDate(bill, due);
  const windowEnd = addDays(due, graceDays);
  return payments.find((p) => p.billId === bill.id && p.date > windowStart && p.date <= windowEnd);
}

function amountText(bill: Bill): string {
  if (bill.amountCents !== undefined) return formatCents(bill.amountCents);
  if (bill.lastAmountCents !== undefined) return `about ${formatCents(bill.lastAmountCents)} (last amount)`;
  return 'amount not set';
}

export interface BillOptions {
  /** Days after the due date a payment still counts as on time. Default 3. */
  graceDays?: number;
}

/** Run once a day. Returns reminders for upcoming bills and alerts for overdue ones. */
export function billAlerts(bills: Bill[], payments: Payment[], today: ISODate, options: BillOptions = {}): Flag[] {
  const grace = options.graceDays ?? 3;
  const flags: Flag[] = [];
  for (const bill of bills) {
    const label = bill.store ? `${bill.store}: ${bill.name}` : bill.name;

    const due = nextDueDate(bill, today);
    const daysLeft = daysBetween(today, due);
    const remindOn = bill.remindDaysBefore ?? [4, 2];
    if ((remindOn.includes(daysLeft) || daysLeft === 0) && !isPaid(bill, due, payments, grace)) {
      const when = daysLeft === 0 ? 'today' : `on ${shortDate(due)} (in ${daysLeft} day${daysLeft === 1 ? '' : 's'})`;
      flags.push({ severity: daysLeft === 0 ? 'urgent' : 'important', code: 'bill_due', store: bill.store,
        message: `${label}, ${amountText(bill)}, is due ${when}.` });
    }

    const lastDue = previousDueDate(bill, today);
    const overdueBy = daysBetween(lastDue, today);
    if (overdueBy > grace && (!bill.trackFrom || lastDue >= bill.trackFrom) && !isPaid(bill, lastDue, payments, overdueBy)) {
      flags.push({ severity: 'urgent', code: 'bill_unpaid', store: bill.store,
        message: `${label}, ${amountText(bill)}, was due ${shortDate(lastDue)} and no payment has been recorded.` });
    }
  }
  return flags;
}

export interface UpcomingBill { bill: Bill; due: ISODate; paid: boolean; amount: string }

/** Every bill due from `today` through `today + days`, soonest first, marked paid or not. */
export function upcomingBills(bills: Bill[], payments: Payment[], today: ISODate, days = 30, options: BillOptions = {}): UpcomingBill[] {
  const grace = options.graceDays ?? 3;
  const end = addDays(today, days);
  const out: UpcomingBill[] = [];
  for (const bill of bills) {
    for (let due = nextDueDate(bill, today); due <= end; due = nextDueDate(bill, addDays(due, 1))) {
      out.push({ bill, due, paid: !!isPaid(bill, due, payments, grace), amount: amountText(bill) });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.bill.name.localeCompare(b.bill.name));
}

export interface BillBook {
  bills: Bill[];
  payments: Payment[];
  /** Day AP started tracking. Bills without their own trackFrom are never flagged unpaid before it. */
  startedOn?: ISODate;
}

/** Bills with the book's start date applied where a bill has none. */
export function billsOf(book: BillBook): Bill[] {
  return book.bills.map((b) => (b.trackFrom || !book.startedOn ? b : { ...b, trackFrom: book.startedOn }));
}

/** Records a payment. A changing bill (no fixed amount) remembers it as its last amount, for the next estimate. */
export function recordPayment(book: BillBook, billId: string, date: ISODate, cents: Cents): BillBook {
  const bill = book.bills.find((b) => b.id === billId);
  if (!bill) throw new Error(`No bill with id "${billId}". Bills: ${book.bills.map((b) => b.id).join(', ')}`);
  return {
    ...book,
    bills: book.bills.map((b) => (b.id === billId && b.amountCents === undefined ? { ...b, lastAmountCents: cents } : b)),
    payments: [...book.payments, { billId, date, cents }],
  };
}
