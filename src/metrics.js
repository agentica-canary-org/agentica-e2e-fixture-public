// Each sample goes into the first inclusive upper bound it fits, or overflow.
const boundsMs = [1, 5, 10, 50, 100, 500, 1000, 5000, 30000];

function checkName(name) {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('Invalid metric name');
}

export function createMetrics() {
  const counters = new Map();
  const histograms = new Map();

  function increment(name, amount = 1) {
    checkName(name);
    const total = (counters.get(name) ?? 0) + amount;
    if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(total)) {
      throw new RangeError('Invalid counter increment');
    }
    counters.set(name, total);
  }

  function observe(name, ms) {
    checkName(name);
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('Invalid latency');
    let histogram = histograms.get(name);
    if (!histogram) {
      histogram = { count: 0, sumMs: 0, buckets: Array(boundsMs.length + 1).fill(0) };
      histograms.set(name, histogram);
    }
    let index = 0;
    while (index < boundsMs.length && ms > boundsMs[index]) index++;
    histogram.buckets[index]++;
    histogram.count++;
    histogram.sumMs += ms;
  }

  function snapshot() {
    return {
      counters: Object.fromEntries(counters),
      boundsMs: [...boundsMs],
      histograms: structuredClone(Object.fromEntries(histograms)),
    };
  }

  function reset() {
    counters.clear();
    histograms.clear();
  }

  return Object.freeze({ increment, observe, snapshot, reset });
}

// Optional synchronous hooks must never change application results or errors.
export function count(metrics, name) {
  try {
    metrics?.increment?.(name);
  } catch {}
}

export function recordDuration(metrics, name, start) {
  try {
    metrics?.observe?.(name, performance.now() - start);
  } catch {}
}
