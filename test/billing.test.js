import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import {
  chargeInvoice, creditInvoice, createInvoice, issueCreditNote, processWebhook, formatMoney, totalOutstanding,
} from '../src/billing.js';

test('charges and credits post signed ledger amounts', () => {
  const repo = createStore().createOrg();
  const { id } = createInvoice(repo, 100);
  assert.equal(chargeInvoice(repo, id, 50), 150);
  assert.equal(creditInvoice(repo, id, 150), 0);
  assert.deepEqual(repo.list('ledgerEntries').map(e => e.deltaCents), [50, -150]);
});

test('credit notes reduce the balance and preserve an immutable reason and signed amount', () => {
  const store = createStore();
  const repo = store.createOrg();
  const { id } = createInvoice(repo, 100);
  assert.equal(issueCreditNote(store, repo.orgId, id, 35, '  Duplicate fee  '), 65);
  assert.equal(repo.get('invoices', id).balanceCents, 65);
  const entries = repo.list('ledgerEntries');
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.orgId, repo.orgId);
  assert.equal(entry.invoiceId, id);
  assert.equal(entry.type, 'credit');
  assert.equal(entry.deltaCents, -35);
  assert.equal(entry.balanceCents, 65);
  assert.equal(entry.reason, 'Duplicate fee');
  assert.throws(() => repo.update('ledgerEntries', { id: entry.id, reason: 'Edited' }), /immutable/);
  assert.deepEqual(repo.get('ledgerEntries', entry.id), entry);
});

test('credit notes respect prior credits and allow exactly the remaining balance', () => {
  const store = createStore();
  const repo = store.createOrg();
  const { id } = createInvoice(repo, 100);
  const issue = amount => issueCreditNote(store, repo.orgId, id, amount, 'Price adjustment');
  assert.throws(() => issue(101), /exceeds/);
  creditInvoice(repo, id, 10);
  assert.equal(issue(60), 30);
  assert.throws(() => issue(31), /exceeds/);
  assert.equal(repo.get('invoices', id).balanceCents, 30);
  assert.equal(issue(30), 0);
  assert.throws(() => issue(1), /exceeds/);
  assert.equal(repo.get('invoices', id).balanceCents, 0);
  assert.deepEqual(repo.list('ledgerEntries').map(e => e.deltaCents), [-10, -60, -30]);
});

test('credit notes cannot access invoices outside the selected organization', () => {
  const store = createStore();
  const owner = store.createOrg();
  const other = store.createOrg();
  const invoice = createInvoice(owner, 100);
  const issue = orgId => issueCreditNote(store, orgId, invoice.id, 1, 'Adjustment');
  assert.throws(() => issue(other.orgId), /Invoice not found/);
  assert.throws(() => issue('missing'), /Unknown organization/);
  assert.deepEqual(owner.get('invoices', invoice.id), invoice);
  assert.deepEqual(owner.list('ledgerEntries'), []);
  assert.deepEqual(other.list('ledgerEntries'), []);
});

test('invalid credit note amounts and reasons leave the invoice and ledger untouched', () => {
  const store = createStore();
  const repo = store.createOrg();
  const invoice = createInvoice(repo, 100);
  const issue = (amount, reason) => issueCreditNote(store, repo.orgId, invoice.id, amount, reason);
  for (const amount of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '5', null, undefined]) {
    assert.throws(() => issue(amount, 'Adjustment'), RangeError);
  }
  for (const reason of ['', ' \t\n', null, undefined, 1, {}]) {
    assert.throws(() => issue(1, reason), /reason/);
  }
  assert.deepEqual(repo.get('invoices', invoice.id), invoice);
  assert.deepEqual(repo.list('ledgerEntries'), []);
});

test('replays return original balance and conflicts fail', () => {
  const repo = createStore().createOrg();
  const invoiceId = createInvoice(repo).id;
  const event = { eventId: 'evt', invoiceId, amountCents: 80, type: 'charge' };
  assert.deepEqual(processWebhook(repo, event), { duplicate: false, balanceCents: 80 });
  creditInvoice(repo, invoiceId, 20);
  assert.deepEqual(processWebhook(repo, event), { duplicate: true, balanceCents: 80 });
  assert.throws(() => processWebhook(repo, { ...event, amountCents: 1 }), /Conflicting/);
  assert.equal(repo.get('invoices', invoiceId).balanceCents, 60);
  assert.equal(repo.list('ledgerEntries').length, 2);
});

test('failed credits remain retryable and event IDs are local to each org', () => {
  const store = createStore();
  for (const repo of [store.createOrg(), store.createOrg()]) {
    const invoiceId = createInvoice(repo).id;
    const event = { eventId: 'evt', invoiceId, amountCents: 1, type: 'credit' };
    assert.throws(() => processWebhook(repo, event), RangeError);
    assert.equal(repo.list('webhooks').length, 0);
    chargeInvoice(repo, invoiceId, 1);
    assert.equal(processWebhook(repo, event).duplicate, false);
  }
});

test('invalid amounts and overflow leave ledger untouched', () => {
  const repo = createStore().createOrg();
  const { id } = createInvoice(repo, Number.MAX_SAFE_INTEGER);
  for (const amount of [0, -1, 0.5, NaN, '5', 1]) {
    assert.throws(() => chargeInvoice(repo, id, amount), RangeError);
  }
  assert.deepEqual(repo.list('ledgerEntries'), []);
});

test('money helpers preserve cents up to safe integer limit', () => {
  assert.equal(formatMoney(Number.MAX_SAFE_INTEGER), '$90,071,992,547,409.91');
  assert.equal(formatMoney(5), '$0.05');
  assert.equal(totalOutstanding([{ balanceCents: 2 }, { balanceCents: 8 }]), 10);
  assert.throws(() => totalOutstanding([{ balanceCents: Number.MAX_SAFE_INTEGER }, { balanceCents: 1 }]));
});
