import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readWeekFolder, classify, fileDate } from '../src/intake/week-folder.ts';

test('file names: store code, report type and date', () => {
  assert.deepEqual(classify('TB_SHIFT4_DEPOSIT_REPORT 2-5 DEC.xls'), { kind: 'shift4', store: 'TB' });
  assert.deepEqual(classify('30-Nov to 6- Dec 2026 Net_Sales_By_Concept.pdf'), { kind: 'focus', store: undefined });
  assert.equal(classify('notes.txt'), undefined);
  assert.equal(fileDate('TB_GH_SALES_REPORT_2-DEC.csv', '2026-11-30'), '2026-12-02');
  assert.equal(fileDate('WD_DD_SALES_REPORT 2-JAN.csv', '2026-12-28'), '2027-01-02');
});

test('reads a week folder and raises the expected flags', async () => {
  const dir = fileURLToPath(new URL('./fixtures/week', import.meta.url));
  const week = await readWeekFolder(dir, '2026-11-30', '2026-12-06');
  assert.equal(week.filesRead.length, 5);
  const bt = week.stores.find((s) => s.store === 'BT')!;
  assert.equal(bt.sygmaCents, 119_30);
  assert.deepEqual(bt.sygmaInvoices, ['1001', '1002']);
  assert.equal(bt.cardDepositedCents, 3890_60);
  assert.deepEqual(bt.platforms.map((p) => [p.platform, p.brand, p.salesCents]),
    [['DoorDash', 'CSC', 27_16], ['Grubhub', 'CSC', 42_46], ['Uber Eats', 'CSC', 187_94], ['Uber Eats', 'WP', 38_56]]);
  const codes = week.flags.filter((f) => f.store === 'BT' || !f.store).map((f) => f.code).sort();
  assert.deepEqual([...new Set(codes)], ['card_batch_late', 'channel_missing', 'channel_no_data', 'file_date_mismatch', 'file_unknown',
    'payout_math', 'report_missing', 'tp_cancelled', 'tp_error_charge', 'tp_missing_incorrect', 'tp_promo']);
  const grid = bt.channels;
  assert.deepEqual(grid.cells['DoorDash'], ['missing', 'ok', 'missing', 'missing', 'missing', 'missing', 'missing']);
  assert.deepEqual(grid.cells['Shift4'], ['missing', 'ok', 'ok', 'ok', 'missing', 'ok', 'ok']);
  assert.ok(week.flags.some((f) => f.message === 'BT, Shift4: no report for Nov 30, Dec 4.'));
  assert.deepEqual(bt.checklist.map((c) => [c.item, c.received]), [['Focus sales report', false], ['Toast sales report', false],
    ['Sygma invoices', true], ['PFG invoices', false], ['Shift4 deposits', true], ['Olo orders', false], ['Focus payroll', false]]);
  assert.ok(week.flags.some((f) => f.message === 'BT: no PFG invoices for Nov 30 to Dec 6.'));
});

test('the inbox log is read, not reported as an unknown file', async () => {
  const { parseReceivedLog } = await import('../src/intake/week-folder.ts');
  assert.deepEqual(parseReceivedLog('"received","from","subject","file"\n"2026-12-07 09:12","a@b.com","DoorDash, daily","x.csv"\n'),
    [{ received: '2026-12-07 09:12', from: 'a@b.com', subject: 'DoorDash, daily', file: 'x.csv' }]);
});
