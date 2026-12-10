import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFocusDaily } from '../src/parsers/focus-daily.ts';
import { parseToastSummary } from '../src/parsers/toast-summary.ts';
import { checkFocusDaily, checkToastSummary, checkPosPeriods, focusFoodPaidOutCents } from '../src/pos-checks.ts';
import { readWeekFolder } from '../src/intake/week-folder.ts';
import { draftStoreWeek } from '../src/weekly-draft.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/pos/${name}`, import.meta.url), 'utf8');
const focus = parseFocusDaily(fx('FOCUS_TB_1DEC_dailysales.csv')).data;
const toast = parseToastSummary(fx('Toast_TB_SalesSummary_2026-12-01_2026-12-01All_data.csv')).data;

test('Focus daily: net sales, cash, cards, paid-out categories, order types, deposit', () => {
  assert.equal(focus.store, 'TB');
  assert.deepEqual([focus.from, focus.to], ['2026-12-01', '2026-12-01']);
  assert.equal(focus.netSalesCents, 2000_00);
  assert.equal(focus.grossCashCents, 500_00);
  assert.equal(focus.paidOutsCents, -60_00);
  assert.equal(focus.paidOutCount, 3);
  assert.equal(focus.tipsPaidOutCents, -40_00);
  assert.equal(focus.netCashCents, 400_00);
  assert.equal(focus.cardCents, 1500_00);
  assert.equal(focus.cashDepositCents, 390_00);
  assert.equal(focus.overShortCents, -10_00);
  assert.deepEqual(focus.paidOutsByCategory, { Groceries: 45_00, 'Pickup Cash': 10_00, Repairs: 5_00 });
  assert.deepEqual(focus.orderTypes['Door Dash'], { count: 6, cents: 150_00 });
  assert.deepEqual(focus.orderTypes['Uber Eats'], { count: 8, cents: 130_00 });
  assert.equal(focus.categories['WP-Bitz'], 7_49);
  assert.equal(focus.discountsCents, 5_00);
});

test('Focus daily: food paid-outs are Groceries + Pickup Cash only', () => {
  assert.equal(focusFoodPaidOutCents(focus), 55_00);
});

test('Focus daily checks: cash short, Wetzel\'s items rung in Focus', () => {
  assert.deepEqual(checkFocusDaily(focus).map((f) => f.code), ['pos_over_short', 'pos_wp_in_focus']);
  assert.match(checkFocusDaily(focus)[0].message, /TB, Focus Dec 1: cash is short \$10\.00/);
  const noDeposit = { ...focus, cashDepositCents: undefined, overShortCents: -400_00 };
  assert.equal(checkFocusDaily(noDeposit)[0].code, 'pos_deposit_not_entered');
});

test('Toast: net sales, payments by type, unpaid orders, deposit', () => {
  assert.equal(toast.store, 'TB');
  assert.equal(toast.netSalesCents, 400_00);
  assert.equal(toast.cashCents, 100_00);
  assert.equal(toast.cardCents, 300_00);
  assert.deepEqual(toast.onlineByType, { 'Online Payment - DoorDash': 25_50 });
  assert.equal(toast.orders, 40);
  assert.deepEqual(checkToastSummary(toast).map((f) => f.code), ['pos_unpaid_orders', 'pos_over_short']);
});

test('POS reports for different dates are flagged', () => {
  assert.equal(checkPosPeriods(focus, { ...toast, from: '2026-11-30' })[0].code, 'pos_period_mismatch');
  assert.equal(checkPosPeriods(focus, toast).length, 0);
});

test('a one-day folder fills the Focus/Toast channels and the report draft', async () => {
  const week = await readWeekFolder(fileURLToPath(new URL('./fixtures/pos', import.meta.url)), '2026-12-01', '2026-12-01');
  const tb = week.stores.find((s) => s.store === 'TB')!;
  assert.deepEqual(tb.channels.cells['Focus'], ['ok']);
  assert.deepEqual(tb.channels.cells['Toast'], ['ok']);
  const d = draftStoreWeek(tb, '2026-12-01', '2026-12-01');
  assert.equal(d.input.sales.focusCents, 2000_00);
  assert.equal(d.input.sales.toastCents, 400_00);
  assert.equal(d.input.foodCost.cashCents, 55_00);
  assert.match(d.text, /^Period \(12\/01\/2026 to 12\/01\/2026\) Store: Turnbull/);
  assert.ok(!week.flags.some((f) => f.code === 'report_missing' && f.store === 'TB' && f.message.includes('Focus sales report')));
});
