const DAY = 86_400_000;
const transitions = new Map([
  ['pending', 'authorized'],
  ['authorized', 'settled'],
  ['settled', 'refunded'],
]);

function instant(value) {
  if (value instanceof Date) value = value.getTime();
  if (typeof value === 'string') {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) {
      throw new RangeError('Expected UTC timestamp');
    }
    const parsed = Date.parse(value);
    if (new Date(parsed).toISOString() !== value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')) {
      throw new RangeError('Invalid calendar date');
    }
    return parsed;
  }
  if (!Number.isSafeInteger(value) || Math.abs(value) > 8.64e15) {
    throw new RangeError('Invalid timestamp');
  }
  return value;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

// Each UTC day is a half-open batch. Delay counts calendar midnights.
export function settlementWindow(authorizedAt, delayDays = 2) {
  if (!Number.isSafeInteger(delayDays) || delayDays < 1) throw new RangeError('Invalid delay');
  const start = Math.floor(instant(authorizedAt) / DAY) * DAY;
  return { start: iso(start), end: iso(start + DAY), settlesAt: iso(start + delayDays * DAY) };
}

export function payoutWindow(payoutAt, delayDays = 2) {
  const { start, end } = settlementWindow(payoutAt, delayDays);
  const offset = delayDays * DAY;
  return { start: iso(instant(start) - offset), end: iso(instant(end) - offset) };
}

export function createOrder(repo, amountCents, now = Date.now()) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new RangeError('Invalid amount');
  return repo.insert('orders', { amountCents, state: 'pending', pendingAt: iso(instant(now)) });
}

export function transitionOrder(repo, id, state, now = Date.now(), delayDays = 2) {
  const order = repo.get('orders', id);
  if (!order) throw new Error('Order not found');
  if (transitions.get(order.state) !== state || !transitions.has(order.state)) {
    throw new Error('Invalid transition');
  }
  const time = instant(now);
  if (time < instant(order[order.state + 'At'])) throw new Error('Out of sequence');
  const patch = { id, state, [state + 'At']: iso(time) };
  if (state === 'authorized') patch.settlesAt = settlementWindow(time, delayDays).settlesAt;
  if (state === 'settled' && time < instant(order.settlesAt)) throw new Error('Settlement too early');
  return repo.update('orders', patch);
}

export function buildDailyPayoutBatches(orders, firstDay, days) {
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError('Invalid day count');
  const firstStart = Math.floor(instant(firstDay) / DAY) * DAY;
  return Array.from({ length: days }, (_, i) => {
    const startMs = firstStart + i * DAY;
    const endMs = startMs + DAY;
    let totalCents = 0;
    let count = 0;
    for (const order of orders) {
      if (order.state !== 'settled' || !order.settledAt) continue;
      const ts = instant(order.settledAt);
      if (ts >= startMs && ts <= endMs) {
        totalCents += order.amountCents;
        count += 1;
      }
    }
    return { start: iso(startMs), end: iso(endMs), count, totalCents };
  });
}
