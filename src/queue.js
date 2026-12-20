export class TimeoutError extends Error {
  constructor() {
    super('Job timed out');
    this.name = 'TimeoutError';
  }
}

export function createQueue({ concurrency = 4, maxPending = 100, timeoutMs = 30_000 } = {}) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 ||
      !Number.isSafeInteger(maxPending) || maxPending < 0 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError('Invalid queue limits');
  }

  const pending = [];
  const waiters = new Set();
  let active = 0;
  let closed = false;

  async function run({ job, resolve, reject }) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const error = new TimeoutError();
      reject(error);
      controller.abort(error);
    }, timeoutMs);
    try {
      resolve(await job(controller.signal));
    } catch (error) {
      reject(error);
    } finally {
      // Even timed-out work occupies a slot until it actually stops.
      clearTimeout(timer);
      active--;
      pump();
    }
  }

  function pump() {
    while (active < concurrency && pending.length) {
      active++;
      const next = pending.shift();
      queueMicrotask(() => run(next));
    }
    if (active === 0) {
      for (const done of waiters) done();
      waiters.clear();
    }
  }

  function enqueue(job) {
    if (closed) return Promise.reject(new Error('Queue closed'));
    if (typeof job !== 'function') return Promise.reject(new TypeError('Expected job function'));
    if (active >= concurrency && pending.length >= maxPending) {
      return Promise.reject(new Error('Queue full'));
    }
    return new Promise((resolve, reject) => {
      pending.push({ job, resolve, reject });
      pump();
    });
  }

  function onIdle() {
    if (active === 0) return Promise.resolve();
    return new Promise(resolve => waiters.add(resolve));
  }

  function close() {
    closed = true;
    return onIdle();
  }

  async function enqueueWithRetry(job, { maxRetries = 2 } = {}) {
    if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw new RangeError('Invalid maxRetries');
    return enqueue(async (signal) => {
      try {
        return await job(signal);
      } catch (err) {
        if (maxRetries > 0 && !signal.aborted) {
          return enqueueWithRetry(job, { maxRetries: maxRetries - 1 });
        }
        throw err;
      }
    });
  }

  return Object.freeze({ enqueue, enqueueWithRetry, onIdle, close, get active() { return active; }, get pending() { return pending.length; } });
}
