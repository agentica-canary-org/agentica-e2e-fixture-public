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

function applyDelta(balanceCents, deltaCents) {
  return cents(cents(balanceCents) + deltaCents);
}

export function totalOutstanding(invoices) {
  return invoices.reduce((subtotal, row) => applyDelta(subtotal, cents(row.balanceCents)), 0);
}

export function formatBillingSummary(invoices) {
  if (invoices.some(row => row.currency !== undefined && row.currency !== 'USD')) {
    throw new Error('Unsupported currency');
  }
  const total = formatMoney(totalOutstanding(invoices));
  return `${invoices.length} ${invoices.length === 1 ? 'invoice' : 'invoices'}, ${total} outstanding`;
}

export function createInvoice(repo, balanceCents = 0) {
  return repo.insert('invoices', { balanceCents: cents(balanceCents), currency: 'USD' });
}

function post(repo, invoiceId, type, amountCents, eventId) {
  if (!['charge', 'credit'].includes(type)) throw new Error('Unsupported billing event');
  if (!cents(amountCents)) throw new RangeError('Amount must be positive');
  const invoice = repo.get('invoices', invoiceId);
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.currency !== 'USD') throw new Error('Unsupported currency');
  const deltaCents = type === 'charge' ? amountCents : -amountCents;
  const balanceCents = applyDelta(invoice.balanceCents, deltaCents);
  const entry = { invoiceId, type, deltaCents, balanceCents, createdAt: new Date().toISOString() };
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

// The ingress adapter authenticates the provider before calling this function.
export function processWebhook(repo, { eventId, invoiceId, type, amountCents }) {
  const previous = repo.get('webhooks', eventId);
  if (previous) {
    if (previous.invoiceId !== invoiceId || previous.type !== type || previous.amountCents !== amountCents) {
      throw new Error('Conflicting event payload');
    }
    return { duplicate: true, balanceCents: previous.balanceCents };
  }
  return { duplicate: false, balanceCents: post(repo, invoiceId, type, amountCents, eventId) };
}
