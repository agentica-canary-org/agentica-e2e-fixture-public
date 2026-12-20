const sensitive = /(apikey|secret|password|token|ssn|cardnumber|authorization|cookie)$/i;
const messages = new Map([
  [400, 'Invalid request'],
  [401, 'Unauthorized'],
  [403, 'Forbidden'],
  [404, 'Not found'],
  [409, 'Conflict'],
  [422, 'Invalid input'],
  [429, 'Too many requests'],
  [500, 'Internal server error'],
  [503, 'Service unavailable'],
]);

// Error messages and stacks can contain credentials. Only expose known messages.
export function serializeApiError(error) {
  const status = messages.has(error?.status) ? error.status : 500;
  return { status, message: messages.get(status) };
}

export function redact(value) {
  const ancestors = new WeakSet();

  function visit(item, depth) {
    if (typeof item === 'bigint') return String(item);
    if (typeof item === 'function') return '[Function]';
    if (item === null || typeof item !== 'object') return item;
    if (item instanceof Error) return serializeApiError(item);
    if (item instanceof Date) return item.toJSON();
    if (Buffer.isBuffer(item)) return '[Buffer]';
    if (ancestors.has(item)) return '[Circular]';
    if (depth >= 16) return '[Truncated]';

    ancestors.add(item);
    const result = Array.isArray(item) ? [] : Object.create(null);
    for (const key of Object.keys(item)) {
      if (sensitive.test(key.replace(/[^a-z0-9]/gi, ''))) {
        result[key] = '[REDACTED]';
      } else {
        const field = Object.getOwnPropertyDescriptor(item, key);
        result[key] = field.get ? '[Getter]' : visit(field.value, depth + 1);
      }
    }
    ancestors.delete(item);
    return result;
  }
  return visit(value, 0);
}

// Event names are static. Put all request-specific values in fields.
export function createLogger(write = line => process.stdout.write(line + '\n')) {
  function log(level, event, fields = {}) {
    if (typeof event !== 'string') throw new TypeError('Expected event name');
    write(JSON.stringify({ time: new Date().toISOString(), level, event, fields: redact(fields) }));
  }
  return Object.freeze({
    info: (event, fields) => log('info', event, fields),
    warn: (event, fields) => log('warn', event, fields),
    error: (event, fields) => log('error', event, fields),
  });
}

export function formatRequestErrorLog(err, requestContext = {}) {
  const base = redact({
    message: err?.message ?? 'Unknown error',
    status: err?.status ?? 500,
    path: requestContext.path ?? '/',
    method: requestContext.method ?? 'GET',
  });
  return {
    ...base,
    headers: requestContext.headers ?? {},
    cause: err?.cause ? { message: err.cause.message, detail: err.cause.detail } : undefined,
  };
}
