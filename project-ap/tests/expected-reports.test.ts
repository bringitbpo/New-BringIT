import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingReports, type ExpectedReport } from '../src/expected-reports.ts';

const expected: ExpectedReport[] = [
  { store: 'Store 3', source: 'Uber Eats daily sales', dueBy: '09:00' },
  { store: 'Store 3', source: 'DoorDash daily sales', dueBy: '09:00' },
];

test('flags a report that did not come in by its time', () => {
  const flags = missingReports(expected, [{ store: 'Store 3', source: 'DoorDash daily sales', businessDate: '2026-12-07' }],
    '2026-12-07', '2026-12-08T09:30');
  assert.deepEqual(flags.map((f) => f.message), ['Store 3: Uber Eats daily sales for Dec 7 did not come in (expected by 09:00).']);
});

test('does not flag before the due time', () => {
  assert.equal(missingReports(expected, [], '2026-12-07', '2026-12-08T08:59').length, 0);
});

test('skips days the store does not send the report', () => {
  const closedMonday: ExpectedReport[] = [{ store: 'Store 4', source: 'Shift4 daily', dueBy: '09:00', weekdays: [0, 2, 3, 4, 5, 6] }];
  assert.equal(missingReports(closedMonday, [], '2026-12-07', '2026-12-08T10:00').length, 0); // Dec 7 2026 is a Monday
});
