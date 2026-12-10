import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billAlerts, nextDueDate, previousDueDate, type Bill } from '../src/bills.ts';

const insurance: Bill = { id: 'ins', name: 'Insurance', frequency: 'monthly', dueDay: 16, amountCents: 45000, trackFrom: '2026-12-01' };

test('insurance due on the 16th: reminders on the 12th and 14th', () => {
  assert.deepEqual(billAlerts([insurance], [], '2026-12-12').map((f) => f.message),
    ['Insurance, $450.00, is due on Dec 16 (in 4 days).']);
  assert.deepEqual(billAlerts([insurance], [], '2026-12-14').map((f) => f.message),
    ['Insurance, $450.00, is due on Dec 16 (in 2 days).']);
  assert.equal(billAlerts([insurance], [], '2026-12-13').length, 0);
});

test('no reminder once it is paid', () => {
  assert.equal(billAlerts([insurance], [{ billId: 'ins', date: '2026-12-10', cents: 45000 }], '2026-12-14').length, 0);
});

test('unpaid after the grace period is flagged as urgent', () => {
  const flags = billAlerts([insurance], [], '2026-12-20');
  assert.equal(flags.length, 1);
  assert.equal(flags[0].severity, 'urgent');
  assert.equal(flags[0].message, 'Insurance, $450.00, was due Dec 16 and no payment has been recorded.');
});

test('a late payment clears the overdue alert', () => {
  assert.equal(billAlerts([insurance], [{ billId: 'ins', date: '2026-12-19', cents: 45000 }], '2026-12-20').length, 0);
});

test('bills that change show the last amount as an estimate', () => {
  const power: Bill = { id: 'pwr', name: 'Electric', frequency: 'monthly', dueDay: 5, lastAmountCents: 31250, store: 'Store 2', trackFrom: '2026-12-10' };
  assert.deepEqual(billAlerts([power], [], '2027-01-01').map((f) => f.message),
    ['Store 2: Electric, about $312.50 (last amount), is due on Jan 5 (in 4 days).']);
});

test('due on the 31st falls on the last day of short months', () => {
  const rent: Bill = { id: 'rent', name: 'Rent', frequency: 'monthly', dueDay: 31 };
  assert.equal(nextDueDate(rent, '2027-02-10'), '2027-02-28');
  assert.equal(previousDueDate(rent, '2027-03-05'), '2027-02-28');
});

test('weekly and yearly bills', () => {
  const produce: Bill = { id: 'veg', name: 'Produce vendor', frequency: 'weekly', dueDay: 5 }; // Friday
  assert.equal(nextDueDate(produce, '2026-12-08'), '2026-12-11');
  assert.equal(previousDueDate(produce, '2026-12-11'), '2026-12-04');
  const license: Bill = { id: 'lic', name: 'Business license', frequency: 'yearly', dueMonth: 3, dueDay: 1 };
  assert.equal(nextDueDate(license, '2026-12-08'), '2027-03-01');
});

test('without a tracking start date, a missed earlier month is flagged', () => {
  const bill: Bill = { id: 'ins', name: 'Insurance', frequency: 'monthly', dueDay: 16, amountCents: 45000 };
  assert.ok(billAlerts([bill], [], '2026-12-12').some((f) => f.code === 'bill_unpaid'));
});

test('upcoming bills for the next N days, and recording a payment', async () => {
  const { upcomingBills, recordPayment } = await import('../src/bills.ts');
  const book = { bills: [
    { id: 'ins', name: 'Insurance', frequency: 'monthly' as const, dueDay: 16, amountCents: 412_50 },
    { id: 'elec', name: 'Electric', frequency: 'monthly' as const, dueDay: 20, lastAmountCents: 890_00 },
    { id: 'svc', name: 'Service', frequency: 'weekly' as const, dueDay: 5, amountCents: 75_00 },
  ], payments: [] };
  const up = upcomingBills(book.bills, book.payments, '2026-12-12', 10);
  assert.deepEqual(up.map((u) => [u.due, u.bill.id, u.paid]), [['2026-12-16', 'ins', false], ['2026-12-18', 'svc', false], ['2026-12-20', 'elec', false]]);
  const after = recordPayment(recordPayment(book, 'ins', '2026-12-15', 412_50), 'elec', '2026-12-19', 905_12);
  const up2 = upcomingBills(after.bills, after.payments, '2026-12-12', 10);
  assert.deepEqual(up2.map((u) => u.paid), [true, false, true]);
  assert.equal(after.bills.find((b) => b.id === 'elec')!.lastAmountCents, 905_12);
  assert.throws(() => recordPayment(book, 'nope', '2026-12-15', 1), /No bill with id "nope"/);
});
