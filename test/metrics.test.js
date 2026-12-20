import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetrics } from '../src/metrics.js';
import { createLogger } from '../src/logger.js';
import { createQueue, TimeoutError } from '../src/queue.js';
import { createStore } from '../src/store.js';

test('counters accumulate independently and reset clears both registries', () => {
  const metrics = createMetrics();
  const empty = createMetrics().snapshot();
  metrics.increment('requests');
  metrics.increment('requests', 3);
  metrics.increment('errors');
  metrics.observe('requests', 10);
  const before = metrics.snapshot();
  assert.deepEqual(before.counters, { requests: 4, errors: 1 });
  assert.deepEqual(createMetrics().snapshot(), empty);
  metrics.reset();
  assert.deepEqual(metrics.snapshot(), empty);
  assert.equal(before.histograms.requests.count, 1);
  metrics.increment('requests');
  assert.equal(metrics.snapshot().counters.requests, 1);
});

test('latencies use inclusive bounds with a separate overflow bucket', () => {
  const metrics = createMetrics();
  for (const ms of [0, 1, 1.5, 5, 30000, 30001]) metrics.observe('work', ms);
  metrics.observe('other', 10);
  const { histograms, boundsMs } = metrics.snapshot();
  assert.deepEqual(boundsMs, [1, 5, 10, 50, 100, 500, 1000, 5000, 30000]);
  assert.deepEqual(histograms.work, {
    count: 6, sumMs: 60008.5, buckets: [2, 2, 0, 0, 0, 0, 0, 0, 1, 1],
  });
  assert.equal(histograms.other.count, 1);
});

test('JSON snapshots detach all mutable state and preserve special names', () => {
  const metrics = createMetrics();
  metrics.increment('__proto__');
  metrics.observe('constructor', 0);
  const copy = metrics.snapshot();
  const expected = JSON.parse(JSON.stringify(copy));
  assert.equal(expected.counters.__proto__, 1);
  copy.counters.__proto__++;
  copy.histograms.constructor.buckets[0]++;
  copy.boundsMs.pop();
  assert.deepEqual(metrics.snapshot(), expected);
});

test('invalid samples and counter overflow leave metrics unchanged', () => {
  const metrics = createMetrics();
  metrics.increment('full', Number.MAX_SAFE_INTEGER);
  const before = metrics.snapshot();
  assert.throws(() => metrics.increment('full'), RangeError);
  for (const name of [null, '', '  ', 1]) {
    assert.throws(() => metrics.increment(name), TypeError);
    assert.throws(() => metrics.observe(name, 0), TypeError);
  }
  for (const value of [-1, NaN, Infinity, '1', null]) {
    assert.throws(() => metrics.increment('bad', value), RangeError);
    assert.throws(() => metrics.observe('bad', value), RangeError);
  }
  assert.throws(() => metrics.increment('bad', 0.5), RangeError);
  assert.deepEqual(metrics.snapshot(), before);
});

test('store counts public operations once, including failures, without tenant data', () => {
  const metrics = createMetrics();
  const store = createStore({ metrics });
  const repo = store.createOrg({ id: 'private-org' });
  repo.insert('users', { id: 'private-id' });
  repo.update('users', { id: 'private-id', active: true });
  assert.equal(store.forOrg(repo.orgId).get('users', 'private-id').active, true);
  const change = { op: 'insert', name: 'jobs', record: { id: 'a' } };
  assert.throws(() => repo.commit([change, change]), /Duplicate/);
  assert.deepEqual(repo.list('jobs'), []);
  repo.commit([change]);
  const snapshot = metrics.snapshot();
  assert.deepEqual(snapshot.counters, {
    'store.createOrg': 1, 'store.forOrg': 1, 'store.insert': 1, 'store.update': 1,
    'store.get': 1, 'store.list': 1, 'store.commit': 2, 'store.commit.errors': 1,
  });
  for (const [name, total] of Object.entries(snapshot.counters)) {
    if (!name.endsWith('.errors')) assert.equal(snapshot.histograms[name].count, total);
  }
  assert.doesNotMatch(JSON.stringify(snapshot), /private/);
});

test('queue measures executed jobs including sync and async errors', async () => {
  const metrics = createMetrics();
  const queue = createQueue({ metrics, concurrency: 1, maxPending: 0 });
  const job = queue.enqueue(() => 42);
  await assert.rejects(queue.enqueue(() => 1), /full/);
  assert.equal(await job, 42);
  await assert.rejects(queue.enqueue(() => { throw new Error('sync'); }), /sync/);
  await assert.rejects(queue.enqueue(async () => { throw new Error('async'); }), /async/);
  await queue.close();
  await assert.rejects(queue.enqueue(() => 1), /closed/);
  const { counters, histograms } = metrics.snapshot();
  assert.deepEqual(counters, { 'queue.started': 3, 'queue.succeeded': 1, 'queue.failed': 2 });
  assert.equal(histograms['queue.execution'].count, 3);
});

test('timeout is the only outcome even if work later resolves or rejects', async () => {
  const metrics = createMetrics();
  const queue = createQueue({ metrics, timeoutMs: 10 });
  const gate = Promise.withResolvers();
  const late = Promise.withResolvers();
  await Promise.all([gate, late].map(job =>
    assert.rejects(queue.enqueue(() => job.promise), TimeoutError)));
  assert.equal(metrics.snapshot().counters['queue.timeouts'], 2);
  assert.deepEqual(metrics.snapshot().histograms, {});
  gate.resolve();
  late.reject(new Error('late'));
  await queue.close();
  const { counters, histograms } = metrics.snapshot();
  assert.deepEqual(counters, { 'queue.started': 2, 'queue.timeouts': 2 });
  assert.equal(histograms['queue.execution'].count, 2);
});

test('logger counts only written errors and keeps fields redacted', () => {
  const metrics = createMetrics();
  const lines = [];
  const logger = createLogger(line => lines.push(line), { metrics });
  logger.info('started');
  logger.warn('retry');
  logger.error('failed', { token: 'sensitive' });
  assert.throws(() => logger.error(null), TypeError);
  assert.equal(JSON.parse(lines[2]).fields.token, '[REDACTED]');
  assert.deepEqual(metrics.snapshot().counters, { 'logger.errors': 1 });
});

test('throwing hooks cannot change results, mask errors or stall the queue', async () => {
  function fail() { throw new Error('metrics unavailable'); }
  const metrics = { increment: fail, observe: fail };
  const repo = createStore({ metrics }).createOrg();
  assert.equal(repo.insert('users', { id: '1' }).id, '1');
  assert.throws(() => repo.insert('users', { id: '1' }), /Duplicate/);
  const lines = [];
  createLogger(line => lines.push(line), { metrics }).error('failed');
  assert.equal(lines.length, 1);
  const queue = createQueue({ metrics, concurrency: 1 });
  const first = queue.enqueue(() => { throw new Error('job failed'); });
  const next = queue.enqueue(() => 42);
  await assert.rejects(first, /job failed/);
  assert.equal(await next, 42);
  await queue.close();
});
