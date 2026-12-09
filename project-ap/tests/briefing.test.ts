import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBriefing } from '../src/briefing.ts';
import type { Flag } from '../src/flags.ts';

test('briefing puts urgent first, adds what to do, and caps what it reads out', () => {
  const flags: Flag[] = [
    { severity: 'important', code: 'tp_error_charge', store: 'HB', message: 'HB, DoorDash Dec 3: $2.17 in error charges.' },
    { severity: 'urgent', code: 'deposit_short', store: 'BT', message: 'BT, Nov 30–Dec 6: deposit is $70.00 short.' },
    { severity: 'urgent', code: 'deposit_short', store: 'BT', message: 'BT, Nov 30–Dec 6: deposit is $70.00 short.' },
    { severity: 'important', code: 'x1', message: 'One.' },
    { severity: 'important', code: 'x2', message: 'Two.' },
    { severity: 'info', code: 'card_batch_late', message: 'Late.' },
  ];
  const b = buildBriefing('Week of Nov 30', flags, { maxSpokenPerLevel: 2 });
  assert.equal(b.urgent.length, 1);
  assert.equal(b.spoken, [
    'Week of Nov 30. I found 1 urgent item and 3 items to review.',
    'Urgent first.',
    'BT, Nov 30 to Dec 6: deposit is $70.00 short. Ask the manager for the missing cash and the deposit slip.',
    'Next, to review.',
    'HB, DoorDash Dec 3: $2.17 in error charges. Dispute the error charge with the platform.',
    'One.',
    'And 1 more on the dashboard.',
    'There is 1 note for your information on the dashboard.',
  ].join('\n'));
});

test('a clean week says so', () => {
  assert.match(buildBriefing('Week of Nov 30', []).spoken, /no urgent items and no items to review\.\nEverything checks out\./);
});
