import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyReport } from '../src/weekly-report.ts';

test('sales, orders and food cost % per store and in total', () => {
  const r = weeklyReport('2026-11-30', '2026-12-06', [
    { store: 'Store 1', channel: 'In-store', date: '2026-12-01', salesCents: 600000, orders: 400 },
    { store: 'Store 1', channel: 'DoorDash', date: '2026-12-01', salesCents: 400000, orders: 100 },
    { store: 'Store 2', channel: 'In-store', date: '2026-12-02', salesCents: 500000, orders: 250 },
    { store: 'Store 2', channel: 'In-store', date: '2026-12-09', salesCents: 999999, orders: 1 }, // next week, ignored
  ], [
    { store: 'Store 1', date: '2026-12-02', vendor: 'Sysco', cents: 280000 },
    { store: 'Store 2', date: '2026-12-03', vendor: 'Sysco', cents: 175000 },
  ], { foodCostTargetPct: 30 });

  const [s1, s2] = r.stores;
  assert.equal(s1.salesCents, 1000000);
  assert.equal(s1.orders, 500);
  assert.equal(s1.foodCostPct, 28);
  assert.equal(s1.salesByChannel.DoorDash, 400000);
  assert.equal(s1.averageOrderCents, 2000);
  assert.equal(s2.foodCostPct, 35);
  assert.equal(r.total.salesCents, 1500000);
  assert.equal(r.total.foodCostPct, 30.3);
  assert.deepEqual(r.flags.map((f) => f.message), ['Store 2: food cost is 35% of sales, above the 30% target.']);
});
