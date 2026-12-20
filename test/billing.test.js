import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import {
  chargeInvoice, creditInvoice, createInvoice, processWebhook, processWebhookAsync, formatMoney, totalOutstanding,
} from '../src/billing.js';

test('charges and credits post signed ledger amounts', () => {
  const repo = createStore().createOrg();
  const { id } = createInvoice(repo, 100);
  assert.equal(chargeInvoice(repo, id, 50), 150);
  assert.equal(creditInvoice(repo, id, 150), 0);
  assert.deepEqual(repo.list('ledgerEntries').map(e => e.deltaCents), [50, -150]);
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

test('async webhook awaits enrichment before posting and skips a sequential replay', async () => {
  const store = createStore();
  const repo = store.createOrg();
  const invoiceId = createInvoice(repo).id;
  const event = { orgId: repo.orgId, eventId: 'evt', invoiceId, type: 'charge' };
  const result = await processWebhookAsync(store, event, {
    async enrichEvent(payload) {
      payload.amountCents = await Promise.resolve(80);
    },
  });
  assert.deepEqual(result, { duplicate: false, balanceCents: 80 });
  assert.deepEqual(await processWebhookAsync(store, event), { duplicate: true });
  assert.equal(repo.get('invoices', invoiceId).balanceCents, 80);
  assert.deepEqual(repo.list('ledgerEntries').map(e => e.deltaCents), [80]);
  assert.equal(repo.get('webhooks', event.eventId).amountCents, 80);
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
