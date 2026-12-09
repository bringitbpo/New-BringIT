import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyMemory, loadMemory, remember, saveMemory, weekTrends, type WeekRecord } from '../src/memory.ts';
import { addDays } from '../src/dates.ts';

const wk = (from: string, o: Partial<WeekRecord> = {}): WeekRecord => ({
  store: 'TB', from, to: addDays(from, 6), savedAt: '2026-12-09T00:00:00Z',
  netSalesCents: 15_000_00, focusCents: 13_000_00, toastCents: 2_000_00, totalFoodCostCents: 3_000_00, laborCents: 4_500_00,
  foodCostPct: 20, cscFoodCostPct: 18, wpFoodCostPct: 40, laborPct: 30, missing: [], flags: [], ...o,
});
const weeks = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'];

test('saving the same store and week again replaces it', () => {
  let m = remember(emptyMemory(), wk('2026-11-30'));
  m = remember(m, wk('2026-11-30', { netSalesCents: 1 }));
  assert.equal(m.weeks.length, 1);
  assert.equal(m.weeks[0].netSalesCents, 1);
});

test('memory survives a save and load; a missing file is an empty memory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ap-mem-'));
  const file = join(dir, 'sub', 'memory.json');
  assert.deepEqual(await loadMemory(file), emptyMemory());
  await saveMemory(file, remember(emptyMemory(), wk('2026-11-30')));
  assert.equal((await loadMemory(file)).weeks[0].from, '2026-11-30');
});

test('flags a sales drop and cost rises against the recent average', () => {
  let m = emptyMemory();
  for (const w of weeks) m = remember(m, wk(w));
  const now = wk('2026-11-30', { netSalesCents: 12_000_00, foodCostPct: 24.2, laborPct: 32.29 });
  const msgs = weekTrends(m, now).map((f) => f.message);
  assert.deepEqual(msgs, [
    'TB, Nov 30–Dec 6: net sales $12,000.00 are 20% below the last 4 weeks\' average ($15,000.00).',
    'TB, Nov 30–Dec 6: food cost is 24.2%, up 4.2 points from the last 4 weeks\' average (20%).',
  ]);
});

test('skips numbers that were missing, and needs history', () => {
  assert.deepEqual(weekTrends(emptyMemory(), wk('2026-11-30', { netSalesCents: 1 })), []);
  let m = emptyMemory();
  for (const w of weeks) m = remember(m, wk(w));
  const now = wk('2026-11-30', { laborPct: 0, foodCostPct: 50, netSalesCents: 1, missing: ['Labor cost', 'Sygma invoices', 'Toast net sales'] });
  assert.deepEqual(weekTrends(m, now), []);
});

test('calls out a problem that repeats 3 weeks in a row', () => {
  let m = emptyMemory();
  const f = [{ code: 'pos_deposit_not_entered', severity: 'important' as const }];
  m = remember(m, wk('2026-11-16', { flags: f }));
  m = remember(m, wk('2026-11-23', { flags: f }));
  const r = weekTrends(m, wk('2026-11-30', { flags: [...f, { code: 'card_batch_late', severity: 'info' }] }));
  assert.deepEqual(r.map((x) => x.code), ['trend_repeat_flag']);
  assert.match(r[0].message, /pos_deposit_not_entered/);
});
