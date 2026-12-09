import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyLabor, type Employee, type Shift } from '../src/labor.ts';

import { addDays } from '../src/dates.ts';

/** One shift per day starting Mon Nov 30, 2026. */
const week = (id: string, store: string, hoursPerDay: number[]): Shift[] =>
  hoursPerDay.map((hours, i) => ({ employeeId: id, store, date: addDays('2026-11-30', i), hours }));

const payrollNY: Employee = { id: 'p1', name: 'Payroll NY', store: 'BT', type: 'payroll', rateCents: 18_00 };
const cashNY: Employee = { id: 'c1', name: 'Cash NY', store: 'BT', type: 'cash', rateCents: 15_00 };
const payrollMD: Employee = { id: 'p2', name: 'Payroll MD', store: 'WD', type: 'payroll', rateCents: 18_00 };

test('payroll: hours over 40 at 1.5x', () => {
  const r = weeklyLabor([payrollNY], week('p1', 'BT', [9, 9, 9, 9, 9]), '2026-11-30', '2026-12-06');
  const e = r.employees[0];
  assert.equal(e.regularMinutes, 40 * 60);
  assert.equal(e.overtimeMinutes, 5 * 60);
  assert.equal(e.regularCents, 720_00);
  assert.equal(e.overtimeCents, 135_00);
  assert.equal(e.totalCents, 855_00);
});

test('cash: same rate for every hour, no overtime premium, no extra hour', () => {
  const r = weeklyLabor([cashNY], week('c1', 'BT', [11, 11, 11, 11, 11]), '2026-11-30', '2026-12-06');
  assert.equal(r.employees[0].overtimeMinutes, 0);
  assert.equal(r.employees[0].extraHours, 0);
  assert.equal(r.totalCents, 825_00);
});

test('payroll in NY: one extra hour for each day over 10 hours', () => {
  const r = weeklyLabor([payrollNY], week('p1', 'BT', [10.5, 8, 10, 11]), '2026-11-30', '2026-12-06');
  assert.equal(r.employees[0].extraHours, 2); // 10.5 and 11; exactly 10 doesn't count
  assert.equal(r.employees[0].extraHourCents, 36_00);
});

test('payroll in Waldorf, MD: overtime yes, extra hour no', () => {
  const r = weeklyLabor([payrollMD], week('p2', 'WD', [11, 11, 11, 11]), '2026-11-30', '2026-12-06');
  assert.equal(r.employees[0].extraHours, 0);
  assert.equal(r.employees[0].overtimeMinutes, 4 * 60);
});

test('shift times, overnight shifts, and flags for missing end time or unknown employee', () => {
  const r = weeklyLabor([payrollNY], [
    { employeeId: 'p1', store: 'BT', date: '2026-12-01', start: '16:00', end: '00:30' },
    { employeeId: 'p1', store: 'BT', date: '2026-12-02', start: '10:00' },
    { employeeId: 'zz', store: 'BT', date: '2026-12-02', hours: 5 },
  ], '2026-11-30', '2026-12-06');
  assert.equal(r.employees[0].regularMinutes, 8.5 * 60);
  assert.deepEqual(r.flags.map((f) => f.code).sort(), ['labor_shift_incomplete', 'labor_unknown_employee']);
});

test('extra hour can be paid at a fixed rate (e.g. minimum wage)', () => {
  const r = weeklyLabor([payrollNY], week('p1', 'BT', [11]), '2026-11-30', '2026-12-06', { extraHourRateCents: 16_50 });
  assert.equal(r.employees[0].extraHourCents, 16_50);
});
