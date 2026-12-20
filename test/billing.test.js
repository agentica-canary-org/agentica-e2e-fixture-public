import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import {
  chargeInvoice, creditInvoice, createInvoice, processWebhook, formatMoney, totalOutstanding,
  formatBillingSummary,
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

test('an empty organization and a paid invoice both have zero outstanding', () => {
  const store = createStore();
  createInvoice(store.createOrg(), 500);
  const repo = store.createOrg();
  assert.equal(totalOutstanding(repo.list('invoices')), 0);
  assert.equal(formatBillingSummary(repo.list('invoices')), '0 invoices, $0.00 outstanding');
  createInvoice(repo);
  assert.equal(formatBillingSummary(repo.list('invoices')), '1 invoice, $0.00 outstanding');
});

test('summary uses current balances after charges and credits without changing invoices', () => {
  const repo = createStore().createOrg();
  const first = createInvoice(repo, 123_400);
  const second = createInvoice(repo, 100);
  chargeInvoice(repo, first.id, 99);
  creditInvoice(repo, second.id, 94);
  createInvoice(repo);
  const invoices = repo.list('invoices');
  assert.equal(totalOutstanding(invoices), 123_505);
  assert.equal(formatBillingSummary(invoices), '3 invoices, $1,235.05 outstanding');
  assert.deepEqual(invoices, repo.list('invoices'));
});

test('USD formatting groups dollars and always includes two cent digits', () => {
  assert.equal(formatMoney(0), '$0.00');
  assert.equal(formatMoney(99), '$0.99');
  assert.equal(formatMoney(100), '$1.00');
  assert.equal(formatMoney(123_456_710), '$1,234,567.10');
});

test('summary preserves the last safe cent and rejects subtotal overflow', () => {
  const invoices = [{ balanceCents: Number.MAX_SAFE_INTEGER - 1 }, { balanceCents: 1 }];
  assert.equal(formatBillingSummary(invoices), '2 invoices, $90,071,992,547,409.91 outstanding');
  assert.throws(() => formatBillingSummary([...invoices, { balanceCents: 1 }]), RangeError);
});

test('invalid balances cannot be masked by other invoices or formatted as money', () => {
  for (const balanceCents of [-1, 0.5, NaN, Infinity, '5', undefined, Number.MAX_SAFE_INTEGER + 1]) {
    const invoices = [{ balanceCents: 100 }, { balanceCents }];
    assert.throws(() => totalOutstanding(invoices), RangeError);
    assert.throws(() => formatBillingSummary(invoices), RangeError);
    assert.throws(() => formatMoney(balanceCents), RangeError);
  }
});

test('summary rejects mixed currencies instead of reporting them as USD', () => {
  const invoices = [{ currency: 'USD', balanceCents: 100 }, { currency: 'EUR', balanceCents: 50 }];
  assert.throws(() => formatBillingSummary(invoices), /Unsupported currency/);
});
