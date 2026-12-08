import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCents, formatCents } from '../src/money.ts';

test('reads amounts the way reports print them', () => {
  assert.equal(toCents('$1,234.56'), 123456);
  assert.equal(toCents('79'), 7900);
  assert.equal(toCents('0.1'), 10);
  assert.equal(toCents('($3.50)'), -350);
  assert.equal(toCents(19.99), 1999);
  assert.throws(() => toCents('abc'));
  assert.throws(() => toCents('1.234'));
});

test('formats cents as dollars', () => {
  assert.equal(formatCents(7000), '$70.00');
  assert.equal(formatCents(123456), '$1,234.56');
  assert.equal(formatCents(-250), '-$2.50');
});

test('no floating point drift: 0.1 + 0.2 is exactly 30 cents', () => {
  assert.equal(toCents('0.10') + toCents('0.20'), 30);
});
