import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftStoreWeek, isoWeek } from '../src/weekly-draft.ts';
import type { StoreWeekData } from '../src/intake/week-folder.ts';

test('ISO week numbers', () => {
  assert.equal(isoWeek('2026-11-30'), 49);
  assert.equal(isoWeek('2026-01-01'), 1);
  assert.equal(isoWeek('2027-01-03'), 53);
});

const bartow = {
  store: 'BT', name: 'Bartow', brands: ['CSC', 'WP'], focusCents: 12_176_09, focusLastYearCents: 0,
  sygmaCents: 2_424_10, sygmaInvoices: ['3227979', '3229666'], pfgCents: 0, pfgInvoices: [],
} as unknown as StoreWeekData;

test('Bartow week 49 from the files plus Fahad\'s extras matches his report', () => {
  const withPfg = { ...bartow, pfgCents: 943_44, pfgInvoices: ['x'] } as StoreWeekData;
  const d = draftStoreWeek(withPfg, '2026-11-30', '2026-12-06',
    { toastCents: 1_934_77, toastLastYearCents: 0, cashPaidOutCents: 47_15, laborCents: 4_556_25 });
  assert.deepEqual(d.missing, []);
  assert.equal(d.result.foodCostPct, 24.2);
  assert.equal(d.result.laborPct, 32.29);
  assert.match(d.text, /^Week#49 \(11\/30\/2026 to 12\/06\/2026\) Store: Bartow/);
});

test('lists what is still missing instead of guessing', () => {
  const d = draftStoreWeek(bartow, '2026-11-30', '2026-12-06');
  assert.deepEqual(d.missing, ['Toast net sales', 'Last year Toast net sales', 'Cash paid-outs (food)', 'PFG invoices', 'Labor cost']);
});

test('Cold Stone-only stores don\'t ask for Toast or PFG', () => {
  const hb = { ...bartow, store: 'HB', name: 'Howard Beach', brands: ['CSC'] } as StoreWeekData;
  assert.deepEqual(draftStoreWeek(hb, '2026-11-30', '2026-12-06').missing, ['Cash paid-outs (food)', 'Labor cost']);
});
