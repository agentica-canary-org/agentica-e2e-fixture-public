import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { getSupportInvoice } from '../src/billing.js';

test('support finds an invoice in the requested org by ID or external reference', () => {
  const store = createStore();
  const repo = store.createOrg({ id: 'a' });
  const invoice = repo.insert('invoices', { id: '1', externalRef: 'INV-123' });
  assert.deepEqual(getSupportInvoice(store, 'a', '1'), invoice);
  assert.deepEqual(getSupportInvoice(store, 'a', 'INV-123'), invoice);
});

test('all collections are tenant scoped even for identical record IDs', () => {
  const store = createStore();
  const a = store.createOrg({ id: 'a' });
  const b = store.createOrg({ id: 'b' });
  assert.equal(a.get('orgs', 'b'), undefined);
  for (const name of ['users', 'invoices', 'ledgerEntries', 'webhooks', 'orders', 'files', 'jobs']) {
    a.insert(name, { id: '1' });
    assert.deepEqual(b.list(name), []);
    b.insert(name, { id: '1' });
    assert.equal(b.get(name, '1').orgId, 'b');
    assert.throws(() => a.update(name, { id: '1', orgId: 'b' }), /Wrong organization/);
  }
});

test('record snapshots isolate nested values', () => {
  const repo = createStore().createOrg();
  const input = { tags: ['a'] };
  const row = repo.insert('files', input);
  input.tags.push('b');
  row.tags.push('c');
  repo.get('files', row.id).tags.pop();
  assert.deepEqual(repo.list('files')[0].tags, ['a']);
});

test('failed batches leave no partial writes', () => {
  const repo = createStore().createOrg();
  const change = { op: 'insert', name: 'jobs', record: { id: '1' } };
  assert.throws(() => repo.commit([change, change]), /Duplicate/);
  assert.deepEqual(repo.list('jobs'), []);
});
