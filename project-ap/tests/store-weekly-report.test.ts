import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcStoreWeek, formatStoreWeek, type StoreWeekInput } from '../src/store-weekly-report.ts';

// Fahad's Bartow report, week 49 (11/30/2026 to 12/06/26).
const bartow: StoreWeekInput = {
  week: 49, fromLabel: '11/30/2026', toLabel: '12/06/26', store: 'Bartow',
  sales: { focusCents: 1217609, toastCents: 193477 },
  lastYear: { focusCents: 0, toastCents: 0 },
  // Cash = paid-out vouchers $2.00 + $36.15 + $9.00. Sygma = invoices 3227979 + 3229666.
  foodCost: { cashCents: 4715, peanutsCents: 0, sygmaCents: 242410, pfgCents: 94344 },
  laborCents: 455625,
};

test('reproduces every number in the Bartow week 49 report', () => {
  const r = calcStoreWeek(bartow);
  assert.equal(r.netSalesCents, 1411086);
  assert.equal(r.diffCents, 1411086);
  assert.equal(r.diffPct, null);
  assert.equal(r.cscFoodCostCents, 247125);
  assert.equal(r.cscFoodCostPct, 20.3);
  assert.equal(r.wpFoodCostPct, 48.76);
  assert.equal(r.totalFoodCostCents, 341469);
  assert.equal(r.foodCostPct, 24.2);
  assert.equal(r.laborPct, 32.29);
});

test('prints in the same format', () => {
  const text = formatStoreWeek(bartow);
  for (const line of [
    "This week's Net sales: $14,110.86", 'Diff in $: +$14,110.86', 'Diff in %: N/A',
    'Total CSC Food Cost: $2,471.25', 'CSC Food Cost %: 20.30%', 'WP Food Cost %: 48.76%',
    'Total Food Cost: $3,414.69', 'Food cost %: 24.20%', 'Labor cost %: 32.29%',
  ]) assert.ok(text.includes(line), `missing: ${line}`);
});

test('with last year sales, diff % is shown with a sign', () => {
  const text = formatStoreWeek({ ...bartow, lastYear: { focusCents: 1000000, toastCents: 0 } });
  assert.ok(text.includes('Diff in $: +$4,110.86'));
  assert.ok(text.includes('Diff in %: +41.11%'));
});

test('labor with an Extra line is also shown without it', () => {
  const i = { week: 49, fromLabel: '11/30/2026', toLabel: '12/06/26', store: 'Test', sales: { focusCents: 10_000_00, toastCents: 0 },
    lastYear: { focusCents: 0, toastCents: 0 }, foodCost: { cashCents: 0, peanutsCents: 0, sygmaCents: 0, pfgCents: 0 },
    laborCents: 3_000_00, laborExtraCents: 500_00 };
  const text = formatStoreWeek(i);
  assert.match(text, /Labor cost: \$3,000\.00\nLabor cost %: 30\.00%\nLabor cost without Extra: \$2,500\.00\nLabor cost % without Extra: 25\.00%$/);
});
