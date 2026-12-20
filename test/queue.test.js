import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, TimeoutError } from '../src/queue.js';

test('capacity and concurrency are bounded and close drains accepted work', async () => {
  const queue = createQueue({ concurrency: 2, maxPending: 1 });
  const gate = Promise.withResolvers();
  const started = [];
  const jobs = [1, 2, 3].map(id => queue.enqueue(async () => {
    started.push(id);
    await gate.promise;
    return id;
  }));
  await assert.rejects(queue.enqueue(() => 4), /full/);
  assert.deepEqual(started, [1, 2]);
  assert.equal(queue.pending, 1);
  const drained = queue.close();
  gate.resolve();
  await drained;
  assert.deepEqual(await Promise.all(jobs), [1, 2, 3]);
  assert.equal(queue.active, 0);
  await assert.rejects(queue.enqueue(() => 5), /closed/);
});

test('sync and async failures leave queue usable', async () => {
  const queue = createQueue({ concurrency: 1 });
  await assert.rejects(queue.enqueue(() => { throw new Error('sync'); }), /sync/);
  await assert.rejects(queue.enqueue(async () => { throw new Error('async'); }), /async/);
  assert.equal(await queue.enqueue(() => 42), 42);
  await queue.onIdle();
});

test('timeout signals cancellation and holds slot until work exits', async () => {
  const queue = createQueue({ concurrency: 1, timeoutMs: 10 });
  const gate = Promise.withResolvers();
  let signal;
  const first = queue.enqueue(s => {
    signal = s;
    return gate.promise;
  });
  const second = queue.enqueue(() => 'done');
  await assert.rejects(first, TimeoutError);
  assert.equal(signal.aborted, true);
  assert.equal(queue.pending, 1);
  gate.reject(new Error('late failure'));
  assert.equal(await second, 'done');
  await queue.close();
});

test('invalid limits fail immediately', () => {
  assert.throws(() => createQueue({ concurrency: 0 }), RangeError);
  assert.throws(() => createQueue({ timeoutMs: Infinity }), RangeError);
});

test('enqueueWithRetry resolves when job succeeds on first attempt', async () => {
  const q = createQueue({ concurrency: 2, timeoutMs: 200 });
  const val = await q.enqueueWithRetry(async () => 'ok', { maxRetries: 2 });
  assert.equal(val, 'ok');
  await q.close();
});
