import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOlo } from '../src/parsers/olo.ts';
import { parseEzcater } from '../src/parsers/ezcater.ts';
import { parseToastWeek } from '../src/parsers/toast-week.ts';
import { parseFocusPayroll } from '../src/parsers/focus-payroll.ts';
import { laborFromPayroll, type LaborConfig } from '../src/labor-payroll.ts';
import { checkOloVsPlatforms } from '../src/third-party.ts';
import { classify } from '../src/intake/week-folder.ts';

const f = (name: string) => readFileSync(new URL(`./fixtures/more/${name}`, import.meta.url));

test('new file names are recognized', () => {
  assert.deepEqual(classify('Shift4_HB_Week49_deposits.xls'), { kind: 'shift4', store: 'HB' });
  assert.deepEqual(classify('TOAST_WTZS-937_SALES_REPORT_Week49.xlsx'), { kind: 'toastWeek', store: 'BT' });
  assert.deepEqual(classify('OLO_HB_Week49_Itemized_Orders.xlsx'), { kind: 'olo', store: 'HB' });
  assert.deepEqual(classify('ezCater_Financial_Report_All_Time.xlsx'), { kind: 'ezcater', store: undefined });
  assert.deepEqual(classify('FOCUS_Week48_payrollreport.xlsx'), { kind: 'payroll', store: undefined });
});

test('Olo: website and app orders per day; third parties kept for cross-checks', () => {
  const r = parseOlo(f('OLO_HB_Week49_Itemized_Orders.xlsx'));
  assert.equal(r.data.store, 'HB');
  assert.deepEqual(r.data.days.map((d) => [d.date, d.orders, d.salesCents]), [['2026-12-01', 2, 3550], ['2026-12-02', 0, 0]]);
  assert.deepEqual(r.data.providers.filter((p) => p.provider === 'Uber').map((p) => [p.orders, p.subtotalCents]), [[2, 3000]]);
});

test('Olo vs platform reports: flags a gap, passes a match', () => {
  const olo = parseOlo(f('OLO_HB_Week49_Itemized_Orders.xlsx')).data.providers;
  const day = (cents: number, orders?: number) => ({ platform: 'Uber Eats' as const, store: 'HB', brand: 'CSC' as const, date: '2026-12-01', salesCents: cents, orders });
  assert.deepEqual(checkOloVsPlatforms('HB', olo, [day(3000, 2)]), []);
  assert.equal(checkOloVsPlatforms('HB', olo, [day(2500)])[0].message,
    'HB, Uber Eats Dec 1: platform report $25.00 but Olo shows $30.00 (2 orders), a $5.00 gap. Check for a cancelled, refunded or missing order.');
});

test('ezCater payouts: fees, delivery net of what ezCater takes back, payout math', () => {
  const r = parseEzcater(f('ezCater_Financial_Report_All_Time.xlsx'));
  assert.deepEqual(r.data.map((p) => [p.store, p.sentOn, p.orders, p.foodCents, p.deliveryFeeCents, p.feesCents, p.totalDueCents]),
    [['ST', '2026-12-02', 1, 11998, 0, -2556, 9704], ['ST', '2026-11-24', 2, 19998, 0, -4446, 17000]]);
  assert.deepEqual(r.flags.map((x) => x.code), ['payout_math']);
});

test('Toast weekly report: day names mapped onto the Monday week, total checked', () => {
  const r = parseToastWeek(f('TOAST_WTZS-937_SALES_REPORT_Week49.xlsx'), '2026-11-30', 'BT');
  assert.equal(r.data.netSalesCents, 400_00);
  assert.deepEqual(r.data.days.map((d) => [d.date, d.netSalesCents]),
    [['2026-11-30', 5050], ['2026-12-01', 1000], ['2026-12-02', 2500], ['2026-12-03', 1450], ['2026-12-04', 0], ['2026-12-05', 20000], ['2026-12-06', 10000]]);
  assert.deepEqual(r.flags, []);
  assert.throws(() => parseToastWeek(f('TOAST_WTZS-937_SALES_REPORT_Week49.xlsx'), '2026-12-01'), /Monday/);
});

test('Focus payroll: shifts, overtime split lines, online-order account left out', () => {
  const r = parseFocusPayroll(f('FOCUS_TB_Week49_payrollreport.xlsx'));
  assert.deepEqual([r.data.store, r.data.from, r.data.to], ['TB', '2026-11-30', '2026-12-06']);
  assert.deepEqual(r.data.employees.map((e) => [e.name, e.centiHours, e.payCents]), [['Doe, Jane', 2000, 40000], ['Roe, Sam', 5050, 85600], ['Boss, Ann', 250, 0]]);
  const ot = r.data.employees[1].shifts[1];
  assert.deepEqual([ot.date, ot.overtime, ot.overtimeCentiHours, ot.overtimePayCents], ['2026-12-02', 'W', 200, 4800]);
  assert.deepEqual(r.flags, []);
});

const payroll = parseFocusPayroll(f('FOCUS_TB_Week49_payrollreport.xlsx')).data;
const base: LaborConfig = { TB: {
  employees: [{ name: 'Doe, Jane', type: 'payroll', rateCents: 20_00 }, { name: 'ROE, sam', type: 'cash', rateCents: 16_00 }],
  flatManagers: [{ name: 'Boss, Ann', weeklyCents: 1_000_00 }, { name: 'Away, Al', weeklyCents: 500_00 }],
  extra: { label: 'Extra', cents: 300_00 },
} };

test('labor: list rates, 10-hour rule for cash and payroll, flat managers every week, Extra on top', () => {
  const l = laborFromPayroll(payroll, base);
  assert.deepEqual(l.lines.map((x) => [x.name, x.kind, x.costCents, x.tenHourCents]), [
    ['Doe, Jane', 'payroll', 420_00, 20_00],   // 20 h x $20 + 1 hour for the 12-hour day
    ['Roe, Sam', 'cash', 840_00, 32_00],       // 50.5 h x $16, no OT premium, + 2 days over 10 h
    ['Boss, Ann', 'flat', 1_000_00, 0],        // hours ignored
    ['Away, Al', 'flat', 500_00, 0],           // paid even with no hours
  ]);
  assert.equal(l.extraCents, 300_00);
  assert.equal(l.laborCents, 3_060_00);
  assert.deepEqual(l.toConfirm, []);
});

test('labor: payroll overtime over 40 hours at 1.5x, or at straight rate when marked', () => {
  const cfg = (straight: boolean): LaborConfig => ({ TB: { ...base.TB, employees: [base.TB.employees[0], { name: 'Roe, Sam', type: 'payroll', rateCents: 16_00, otAtStraightRate: straight }] } });
  const roe = (c: LaborConfig) => laborFromPayroll(payroll, c).lines.find((x) => x.name === 'Roe, Sam')!;
  assert.deepEqual([roe(cfg(false)).overtimeCentiHours, roe(cfg(false)).overtimeCents, roe(cfg(false)).costCents], [1050, 252_00, 924_00]);
  assert.equal(roe(cfg(true)).costCents, 840_00); // 50.5 h x $16 + $32 for two 10-hour days
});

test('labor: a name not on the list is priced as possible pay and asked about', () => {
  const cfg: LaborConfig = { TB: { ...base.TB, employees: [{ name: 'Doe, Janet', type: 'cash', rateCents: 18_00 }, base.TB.employees[1]], fallback: { type: 'payroll', rateCents: 17_00 } } };
  const l = laborFromPayroll(payroll, cfg);
  assert.deepEqual(l.toConfirm, ['Doe, Jane']);
  assert.equal(l.flags[0].message, 'TB, Nov 30–Dec 6: "Doe, Jane" (20.00 hours) is not on the list. Possible pay $357.00 as payroll at $17.00/hour. Is this Doe, Janet (cash $18.00)? Please confirm.');
});

test('labor: exactly 10.00 hours does not count; Maryland has no 10-hour rule', () => {
  const p = { ...payroll, employees: [{ name: 'Doe, Jane', centiHours: 1000, payCents: 0, shifts: [{ job: 'Crew', date: '2026-11-30', centiHours: 1000, rateCents: 0, payCents: 0 }] },
    { name: 'Roe, Sam', centiHours: 1001, payCents: 0, shifts: [{ job: 'Crew', date: '2026-11-30', centiHours: 1001, rateCents: 0, payCents: 0 }] }] };
  assert.deepEqual(laborFromPayroll(p, base).lines.slice(0, 2).map((x) => x.tenHourCents), [0, 16_00]);
  assert.deepEqual(laborFromPayroll({ ...p, store: 'WD' }, { WD: base.TB }).lines.slice(0, 2).map((x) => x.tenHourCents), [0, 0]);
});
