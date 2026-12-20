// Monetary values are USD cents. Charges increase the outstanding balance.
function cents(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid cent amount');
  return value;
}

export function formatMoney(amount) {
  const exact = BigInt(cents(amount));
  const dollars = (exact / 100n).toLocaleString('en-US');
  return '$' + dollars + '.' + String(exact % 100n).padStart(2, '0');
}

export function totalOutstanding(invoices) {
  return invoices.reduce((sum, row) => cents(sum + cents(row.balanceCents)), 0);
}

export function createInvoice(repo, balanceCents = 0) {
  return repo.insert('invoices', { balanceCents: cents(balanceCents), currency: 'USD' });
}

function post(repo, invoiceId, type, amountCents, { eventId, reason } = {}) {
  if (!['charge', 'credit'].includes(type)) throw new Error('Unsupported billing event');
  if (!cents(amountCents)) throw new RangeError('Amount must be positive');
  const invoice = repo.get('invoices', invoiceId);
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.currency !== 'USD') throw new Error('Unsupported currency');
  const deltaCents = type === 'charge' ? amountCents : -amountCents;
  const balance = cents(invoice.balanceCents);
  if (type === 'credit' && amountCents > balance) throw new RangeError('Credit exceeds invoice balance');
  const balanceCents = cents(balance + deltaCents);
  const entry = { invoiceId, type, deltaCents, balanceCents, createdAt: new Date().toISOString() };
  if (reason !== undefined) entry.reason = reason;
  const changes = [
    { op: 'update', name: 'invoices', record: { id: invoiceId, balanceCents } },
    { op: 'insert', name: 'ledgerEntries', record: { ...entry, eventId } },
  ];
  if (eventId !== undefined) {
    changes.push({
      op: 'insert', name: 'webhooks',
      record: { id: eventId, invoiceId, type, amountCents, balanceCents },
    });
  }
  repo.commit(changes);
  return balanceCents;
}

export function chargeInvoice(repo, invoiceId, amountCents) {
  return post(repo, invoiceId, 'charge', amountCents);
}

export function creditInvoice(repo, invoiceId, amountCents) {
  return post(repo, invoiceId, 'credit', amountCents);
}

export function issueCreditNote(store, orgId, invoiceId, amountCents, reason) {
  if (typeof reason !== 'string' || !reason.trim()) throw new TypeError('Credit note reason required');
  return post(store.forOrg(orgId), invoiceId, 'credit', amountCents, { reason: reason.trim() });
}

// The ingress adapter authenticates the provider before calling this function.
export function processWebhook(repo, { eventId, invoiceId, type, amountCents }) {
  const previous = repo.get('webhooks', eventId);
  if (previous) {
    if (previous.invoiceId !== invoiceId || previous.type !== type || previous.amountCents !== amountCents) {
      throw new Error('Conflicting event payload');
    }
    return { duplicate: true, balanceCents: previous.balanceCents };
  }
  return { duplicate: false, balanceCents: post(repo, invoiceId, type, amountCents, { eventId }) };
}
