import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileCash, type CashInput } from '../src/cash-reconciliation.ts';

// Fahad's example: $350 cash sales, $80 paid-out with $78 of receipts, $200 deposited.
const example: CashInput = {
  store: 'Store 3',
  from: '2026-12-05',
  to: '2026-12-05',
  cashSales: [{ date: '2026-12-05', cents: 35000 }],
  paidOuts: [{ id: 'po-1', date: '2026-12-05', cents: 8000, reason: 'groceries',
    receipts: [{ id: 'r-1', cents: 5000, confirmed: true }, { id: 'r-2', cents: 2800, confirmed: true }] }],
  deposits: [{ id: 'dep-1', from: '2026-12-05', to: '2026-12-05', cents: 20000, confirmed: true }],
};

test("Fahad's example: $70 short and $2 with no receipt", () => {
  const r = reconcileCash(example);
  assert.equal(r.status, 'complete');
  assert.equal(r.expectedDepositCents, 27000);
  assert.equal(r.depositGapCents, 7000);
  assert.equal(r.paidOuts[0].gapCents, 200);
  assert.deepEqual(r.flags.map((f) => f.message), [
    'Store 3, Dec 5: deposit is $70.00 short (expected $270.00, deposited $200.00).',
    'Store 3, Dec 5: paid-out has $2.00 with no receipt (paid out $80.00, receipts $78.00).',
  ]);
});

test('everything matches: no flags', () => {
  const r = reconcileCash({ ...example,
    paidOuts: [{ id: 'po-1', date: '2026-12-05', cents: 8000, receipts: [{ id: 'r-1', cents: 8000, confirmed: true }] }],
    deposits: [{ id: 'dep-1', from: '2026-12-05', to: '2026-12-05', cents: 27000, confirmed: true }] });
  assert.equal(r.flags.length, 0);
});

test('small differences within tolerance are ignored', () => {
  const r = reconcileCash({ ...example,
    paidOuts: [{ id: 'po-1', date: '2026-12-05', cents: 8000, receipts: [{ id: 'r-1', cents: 7950, confirmed: true }] }],
    deposits: [{ id: 'dep-1', from: '2026-12-05', to: '2026-12-05', cents: 26960, confirmed: true }] });
  assert.equal(r.flags.length, 0);
});

test('one deposit covering three days', () => {
  const r = reconcileCash({
    store: 'Store 1', from: '2026-12-01', to: '2026-12-07',
    cashSales: [
      { date: '2026-12-01', cents: 30000 }, { date: '2026-12-02', cents: 25000 }, { date: '2026-12-03', cents: 20000 },
    ],
    paidOuts: [{ id: 'po', date: '2026-12-02', cents: 5000, receipts: [{ id: 'r', cents: 5000, confirmed: true }] }],
    deposits: [{ id: 'dep', from: '2026-12-01', to: '2026-12-03', cents: 70000, confirmed: true }],
  });
  assert.equal(r.deposits[0].expectedCents, 70000);
  assert.equal(r.flags.length, 0);
});

test('a day with cash sales but no deposit slip is flagged', () => {
  const r = reconcileCash({
    store: 'Store 1', from: '2026-12-01', to: '2026-12-02',
    cashSales: [{ date: '2026-12-01', cents: 10000 }, { date: '2026-12-02', cents: 10000 }],
    paidOuts: [],
    deposits: [{ id: 'dep', from: '2026-12-01', to: '2026-12-01', cents: 10000, confirmed: true }],
  });
  assert.deepEqual(r.flags.map((f) => f.code), ['deposit_slip_missing']);
  assert.equal(r.depositGapCents, 10000);
});

test('paid-out with no receipt is flagged', () => {
  const r = reconcileCash({ ...example,
    paidOuts: [{ id: 'po-1', date: '2026-12-05', cents: 8000, reason: 'groceries', receipts: [] }],
    deposits: [{ id: 'dep-1', from: '2026-12-05', to: '2026-12-05', cents: 27000, confirmed: true }] });
  assert.deepEqual(r.flags.map((f) => f.message), ['Store 3, Dec 5: paid-out of $80.00 (groceries) has no receipt.']);
});

test('unconfirmed photo values block a final answer', () => {
  const r = reconcileCash({ ...example,
    deposits: [{ id: 'dep-1', from: '2026-12-05', to: '2026-12-05', cents: 20000, confirmed: false }] });
  assert.equal(r.status, 'needs_confirmation');
  assert.deepEqual(r.flags.map((f) => f.code), ['needs_confirmation']);
});

test('overlapping deposit slips are flagged', () => {
  const r = reconcileCash({
    store: 'Store 2', from: '2026-12-01', to: '2026-12-03',
    cashSales: [{ date: '2026-12-02', cents: 10000 }],
    paidOuts: [],
    deposits: [
      { id: 'a', from: '2026-12-01', to: '2026-12-02', cents: 10000, confirmed: true },
      { id: 'b', from: '2026-12-02', to: '2026-12-03', cents: 0, confirmed: true },
    ],
  });
  assert.ok(r.flags.some((f) => f.code === 'deposit_overlap'));
});
