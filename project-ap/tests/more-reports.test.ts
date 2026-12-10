import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOlo } from '../src/parsers/olo.ts';
import { parseEzcater } from '../src/parsers/ezcater.ts';
import { parseToastWeek } from '../src/parsers/toast-week.ts';
import { parseFocusPayroll } from '../src/parsers/focus-payroll.ts';
import { laborFromPayroll } from '../src/labor-payroll.ts';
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
  assert.deepEqual(r.data.employees.map((e) => [e.name, e.minutes / 60, e.payCents]), [['Doe, Jane', 20, 40000], ['Roe, Sam', 50.5, 85600], ['Boss, Ann', 2.5, 0]]);
  const ot = r.data.employees[1].shifts[1];
  assert.deepEqual([ot.date, ot.overtime, ot.overtimeMinutes, ot.overtimePayCents], ['2026-12-02', 'W', 120, 4800]);
  assert.deepEqual(r.flags, []);
});

test('labor: payroll keeps overtime and gets the 10-hour extra hour; cash gets base rate only', () => {
  const p = parseFocusPayroll(f('FOCUS_TB_Week49_payrollreport.xlsx')).data;
  const l = laborFromPayroll(p, { TB: { 'Doe, Jane': 'payroll', 'roe,  sam': 'cash' } });
  assert.deepEqual(l.lines.map((x) => [x.name, x.costCents, x.extraHourCents]), [['Doe, Jane', 42000, 2000], ['Roe, Sam', 80800, 0], ['Boss, Ann', 0, 0]]);
  assert.equal(l.laborCents, 122800);
  assert.deepEqual(l.flags.map((x) => x.code), ['labor_type_unknown', 'labor_no_rate', 'labor_extra_hour', 'labor_cash_overtime']);
  // With no list, Focus pay is used and AP says how much the 10-hour rule would add.
  const none = laborFromPayroll(p);
  assert.equal(none.laborCents, 125600);
  assert.match(none.flags.find((x) => x.code === 'labor_extra_hour')!.message, /Doe, Jane worked over 10 hours on Nov 30\. If payroll, add 1 hour per day \(\$20\.00\)/);
});
