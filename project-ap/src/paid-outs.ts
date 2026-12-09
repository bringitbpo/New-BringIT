// Paid-out vouchers (cash taken from the register, printed by Focus) matched to their purchase receipts.
// Voucher fields follow the Focus "Paidout Voucher": date/time, amount, employee, category, vendor, invoice,
// comment, approved by. Checks:
//  - a voucher with no receipt
//  - receipts that don't add up to the voucher (more than the tolerance)
//  - a receipt paid by card while the voucher took cash from the register (likely a reimbursement)
//  - a voucher approved by the same person who took the cash
// Food paid-outs add up to the "Food cost cash" line of the weekly report.

import { type Cents, formatCents, sumCents } from './money.ts';
import { type ISODate, inRange, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';

export interface PaidOutReceipt {
  id: string;
  vendor?: string;
  cents: Cents;
  paidWith: 'cash' | 'card' | 'unknown';
  /** false while an AI-read value waits for an agent to confirm it. */
  confirmed: boolean;
}

export interface PaidOutVoucher {
  id: string;
  store: string;
  date: ISODate;
  /** "HH:MM" from the voucher. */
  time?: string;
  cents: Cents;
  employee: string;
  /** Focus category, e.g. "Groceries", "Pickup Cash". */
  category: string;
  vendor?: string;
  comment?: string;
  approvedBy?: string;
  receipts: PaidOutReceipt[];
}

export interface PaidOutOptions {
  toleranceCents?: Cents;
  /** Categories that count as food cost. Default: Groceries, Pickup Cash. */
  foodCategories?: string[];
}

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export function checkPaidOuts(vouchers: PaidOutVoucher[], from: ISODate, to: ISODate, options: PaidOutOptions = {}) {
  const tol = options.toleranceCents ?? 100;
  const food = (options.foodCategories ?? ['Groceries', 'Pickup Cash']).map((c) => c.toLowerCase());
  const week = vouchers.filter((v) => inRange(v.date, from, to));
  const flags: Flag[] = [];
  const foodByStore = new Map<string, Cents>();

  for (const v of week) {
    const where = `${v.store}, ${shortDate(v.date)}: paid-out ${formatCents(v.cents)} (${v.employee}${v.vendor ? `, ${v.vendor}` : ''})`;
    if (food.includes(v.category.trim().toLowerCase())) foodByStore.set(v.store, (foodByStore.get(v.store) ?? 0) + v.cents);

    const unconfirmed = v.receipts.filter((r) => !r.confirmed);
    if (unconfirmed.length) {
      flags.push({ severity: 'important', code: 'needs_confirmation', store: v.store,
        message: `${where}: receipt amount needs an agent to confirm.` });
      continue;
    }
    if (v.receipts.length === 0) {
      flags.push({ severity: 'important', code: 'receipt_missing', store: v.store, message: `${where}: no receipt.` });
    } else {
      const total = sumCents(v.receipts.map((r) => r.cents));
      const gap = v.cents - total;
      if (gap > tol) flags.push({ severity: 'important', code: 'receipt_short', store: v.store,
        message: `${where}: receipts total ${formatCents(total)}, ${formatCents(gap)} not accounted for.` });
      else if (gap < -tol) flags.push({ severity: 'info', code: 'receipt_over', store: v.store,
        message: `${where}: receipts total ${formatCents(total)}, more than the cash taken.` });
      const card = v.receipts.filter((r) => r.paidWith === 'card');
      if (card.length) flags.push({ severity: 'important', code: 'paidout_card_receipt', store: v.store,
        message: `${where}: the receipt was paid by card, but cash was taken from the register. Likely a reimbursement; confirm it's allowed.` });
    }
    if (same(v.approvedBy, v.employee)) flags.push({ severity: 'info', code: 'paidout_self_approved', store: v.store,
      message: `${where}: approved by the same person who took the cash.` });
  }
  return { foodCashByStore: Object.fromEntries(foodByStore) as Record<string, Cents>, flags };
}
