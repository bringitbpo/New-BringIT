import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPaidOuts, type PaidOutVoucher } from '../src/paid-outs.ts';

// Same shape as the Bartow week 49 vouchers (names changed).
const vouchers: PaidOutVoucher[] = [
  { id: 'v1', store: 'BT', date: '2026-12-03', time: '23:01', cents: 2_00, employee: 'Emp A', category: 'Groceries', comment: 'BANANA', approvedBy: 'Emp A',
    receipts: [{ id: 'r1', vendor: 'Grocery store', cents: 1_58, paidWith: 'cash', confirmed: true }] },
  { id: 'v2', store: 'BT', date: '2026-12-05', time: '12:15', cents: 36_15, employee: 'Emp B', category: 'Groceries', vendor: 'STOP AND SHOP', approvedBy: 'Emp B',
    receipts: [{ id: 'r2', vendor: 'Stop & Shop', cents: 36_15, paidWith: 'card', confirmed: true }] },
  { id: 'v3', store: 'BT', date: '2026-12-06', time: '12:08', cents: 9_00, employee: 'Emp C', category: 'Pickup Cash', vendor: 'FOOD UNIVERSE', approvedBy: 'Manager',
    receipts: [] },
];

test('food cash paid-outs add up to the weekly report line ($47.15 for Bartow week 49)', () => {
  assert.equal(checkPaidOuts(vouchers, '2026-11-30', '2026-12-06').foodCashByStore.BT, 47_15);
});

test('flags: card receipt for a cash paid-out, missing receipt, self-approved; small gap ignored', () => {
  const { flags } = checkPaidOuts(vouchers, '2026-11-30', '2026-12-06');
  assert.deepEqual(flags.map((f) => f.code), ['paidout_self_approved', 'paidout_card_receipt', 'paidout_self_approved', 'receipt_missing']);
  assert.match(flags[1].message, /BT, Dec 5: paid-out \$36\.15 \(Emp B, STOP AND SHOP\): the receipt was paid by card/);
});

test('receipts short by more than the tolerance; unconfirmed receipts wait for an agent', () => {
  const v: PaidOutVoucher = { ...vouchers[0], approvedBy: 'Manager', cents: 10_00 };
  assert.deepEqual(checkPaidOuts([v], '2026-12-01', '2026-12-07').flags.map((f) => f.code), ['receipt_short']);
  const u: PaidOutVoucher = { ...v, receipts: [{ ...v.receipts[0], confirmed: false }] };
  assert.deepEqual(checkPaidOuts([u], '2026-12-01', '2026-12-07').flags.map((f) => f.code), ['needs_confirmation']);
});

test('non-food categories are not food cost', () => {
  const v: PaidOutVoucher = { ...vouchers[0], category: 'Repairs' };
  assert.equal(checkPaidOuts([v], '2026-12-01', '2026-12-07').foodCashByStore.BT, undefined);
});
