import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCardDeposits } from '../src/card-deposits.ts';
import { checkThirdParty } from '../src/third-party.ts';
import type { CardDeposit } from '../src/parsers/shift4.ts';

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
