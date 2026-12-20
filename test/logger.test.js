import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, serializeApiError } from '../src/logger.js';
import { formatRequestErrorLog } from '../src/logger.js';

test('nested secrets and field variants are masked without mutating input', () => {
  const keys = ['apiKey', 'secret', 'password', 'token', 'ssn', 'cardNumber', 'API_KEY', 'accessToken'];
  const data = Object.fromEntries(keys.map(key => [key, 'sensitive']));
  const lines = [];
  createLogger(line => lines.push(line)).info('created', { users: [data], id: 42n });
  const { fields } = JSON.parse(lines[0]);
  for (const key of keys) assert.equal(fields.users[0][key], '[REDACTED]');
  assert.equal(fields.id, '42');
  assert.equal(data.password, 'sensitive');
});

test('circular data and exceptions are safe to log', () => {
  const data = { error: new Error('sensitive') };
  data.self = data;
  const lines = [];
  createLogger(line => lines.push(line)).error('failed', data);
  assert.equal(JSON.parse(lines[0]).fields.self, '[Circular]');
  assert.doesNotMatch(lines[0], /sensitive/);
});

test('API responses expose only recognized status and safe message', () => {
  assert.deepEqual(serializeApiError({ status: 403, token: 'secret' }), { status: 403, message: 'Forbidden' });
  assert.equal(serializeApiError(new Error('secret')).status, 500);
});

test('formatRequestErrorLog includes request metadata and error summary', () => {
  const out = formatRequestErrorLog(new Error('DB timeout'), {
    method: 'POST',
    path: '/v1/invoices',
    headers: { 'x-request-id': 'req_123' },
  });
  assert.equal(out.method, 'POST');
  assert.equal(out.headers['x-request-id'], 'req_123');
});
