import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { settlementWindow, payoutWindow, createOrder, transitionOrder } from '../src/settlement.js';

test('leap day batch excludes next midnight and reverses from payout date', () => {
  const start = '2024-02-29T00:00:00.000Z';
  const end = '2024-03-01T00:00:00.000Z';
  const settlesAt = '2024-03-02T00:00:00.000Z';
  assert.deepEqual(settlementWindow(Date.parse(end) - 1), { start, end, settlesAt });
  assert.equal(settlementWindow(end).start, end);
  assert.deepEqual(payoutWindow(settlesAt), { start, end });
});

test('ambiguous times and impossible dates are rejected', () => {
  for (const time of ['2023-02-29T00:00:00Z', '2025-01-01T00:00:00', NaN, new Date(NaN)]) {
    assert.throws(() => settlementWindow(time), RangeError);
  }
  assert.throws(() => payoutWindow(0, -1), RangeError);
});

test('order transitions enforce chronology and the original settlement date', () => {
  const repo = createStore().createOrg();
  const { id } = createOrder(repo, 100, 10);
  const move = (state, time) => transitionOrder(repo, id, state, time);
  assert.throws(() => move('settled', 20), /transition/);
  assert.throws(() => move('authorized', 9), /sequence/);
  const due = Date.parse(move('authorized', 20).settlesAt);
  assert.throws(() => move('settled', due - 1), /early/);
  assert.equal(move('settled', due).state, 'settled');
  assert.equal(move('refunded', due).state, 'refunded');
  assert.throws(() => move('authorized', due), /transition/);
});
