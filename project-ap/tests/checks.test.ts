import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCardDeposits, checkCardVsPos } from '../src/card-deposits.ts';
import { checkThirdParty } from '../src/third-party.ts';
import type { CardDeposit } from '../src/parsers/shift4.ts';
import { checkDailyChannels, dayList } from '../src/daily-channels.ts';
import { storeByCode } from '../src/config/stores.ts';

const dep = (batchDate: string, cents: number, depositDate = batchDate, reference = batchDate + cents): CardDeposit =>
  ({ store: 'TB', merchantId: 'm', reference, cents, batchDate, depositDate });

test('card: missing day with a double batch the next day = probably settled after midnight', () => {
  const r = checkCardDeposits('TB', '2026-12-01', '2026-12-03', [dep('2026-12-01', 1000_00), dep('2026-12-03', 900_00), dep('2026-12-03', 950_00, '2026-12-03', 'x')]);
  assert.deepEqual(r.flags.map((f) => f.code), ['card_batch_late']);
});

test('card: missing day with an oversized next batch = probably combined', () => {
  const r = checkCardDeposits('TB', '2026-12-02', '2026-12-06', [dep('2026-12-02', 1007_47), dep('2026-12-03', 941_72), dep('2026-12-04', 1339_76), dep('2026-12-06', 3193_33)]);
  assert.equal(r.flags[0].code, 'card_batch_combined');
  assert.match(r.flags[0].message, /about 3x a normal day/);
});

test('card: slow deposit, duplicate reference, and mismatch with POS card sales', () => {
  const r = checkCardDeposits('TB', '2026-12-01', '2026-12-02',
    [dep('2026-12-01', 500_00, '2026-12-06', 'R1'), dep('2026-12-02', 400_00, '2026-12-03', 'R1')],
    [{ date: '2026-12-02', cents: 450_00 }]);
  assert.deepEqual(r.flags.map((f) => f.code).sort(), ['card_deposit_slow', 'card_duplicate', 'card_mismatch']);
});

test('third party: platform vs POS sales mismatch and high fees', () => {
  const r = checkThirdParty([
    { platform: 'Grubhub', store: 'BT', brand: 'CSC', date: '2026-12-02', salesCents: 100_00, orders: 4, feesCents: -35_00, netPayoutCents: 65_00 },
  ], [{ store: 'BT', platform: 'Grubhub', date: '2026-12-02', cents: 90_00 }], { maxFeePct: 30 });
  assert.equal(r.totals[0].feePct, 35);
  assert.deepEqual(r.flags.map((f) => f.code), ['tp_fees_high', 'tp_pos_mismatch']);
  assert.match(r.flags[1].message, /\$10\.00 missing from POS/);
});


test('daily channels: missing, $0 and negative days are flagged; Toast only where Wetzel\'s is sold', () => {
  const r = checkDailyChannels(storeByCode('BT')!, '2026-12-01', '2026-12-03', [
    { store: 'BT', channel: 'DoorDash', date: '2026-12-01', cents: 100_00 },
    { store: 'BT', channel: 'DoorDash', date: '2026-12-02', cents: 0 },
    { store: 'BT', channel: 'Olo', date: '2026-12-01', cents: -5_00 },
  ]);
  assert.deepEqual(r.grid.cells['DoorDash'], ['ok', 'zero', 'missing']);
  assert.ok(r.grid.channels.includes('Toast'));
  assert.ok(!checkDailyChannels(storeByCode('HB')!, '2026-12-01', '2026-12-01', []).grid.channels.includes('Toast'));
  const codes = r.flags.map((f) => f.code);
  assert.ok(codes.includes('channel_zero') && codes.includes('channel_negative') && codes.includes('channel_missing'));
});

test('day lists read as ranges', () => {
  assert.equal(dayList(['2026-11-30', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-06']), 'Nov 30, Dec 2–4, Dec 6');
});

test('weekly Focus/Toast reports cover every day of their range; $0 flagged once', () => {
  const r = checkDailyChannels(storeByCode('TB')!, '2026-11-30', '2026-12-06', [
    { store: 'TB', channel: 'Focus', date: '2026-11-30', to: '2026-12-06', cents: 12_000_00 },
    { store: 'TB', channel: 'Toast', date: '2026-11-30', to: '2026-12-06', cents: 0 },
  ]);
  assert.ok(r.grid.cells['Focus'].every((c) => c === 'ok'));
  assert.ok(r.grid.cells['Toast'].every((c) => c === 'zero'));
  assert.deepEqual(r.flags.filter((f) => f.code === 'channel_zero').map((f) => f.message), ['TB, Toast Nov 30–Dec 6: $0.00 sales. Was the store closed or the channel down?']);
});

test('Focus card sales vs Shift4 batches for the week', () => {
  const dep = (batchDate: string, cents: number) => ({ store: 'TB', merchantId: 'x', reference: batchDate, cents, batchDate, depositDate: batchDate });
  const week = ['2026-11-30', '2026-12-01', '2026-12-02'].map((d) => dep(d, 1_000_00));
  assert.deepEqual(checkCardVsPos('TB', '2026-11-30', '2026-12-02', 3_000_50, week), []);
  const late = checkCardVsPos('TB', '2026-11-30', '2026-12-03', 3_900_00, [...week, dep('2026-12-04', 900_00)]);
  assert.deepEqual(late.map((f) => f.code), ['card_pos_late_batch']);
  const off = checkCardVsPos('TB', '2026-11-30', '2026-12-02', 3_250_00, week);
  assert.equal(off[0].message, 'TB, Nov 30–Dec 2: Focus card sales $3,250.00 but Shift4 batches $3,000.00 (short $250.00). Check for an unsettled batch, a card refund, or a sale rung as card by mistake.');
});
