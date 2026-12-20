import { randomUUID } from 'node:crypto';
import { count, recordDuration } from './metrics.js';

const collections = ['orgs', 'users', 'invoices', 'ledgerEntries', 'webhooks', 'orders', 'files', 'jobs'];

function identifier(value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Invalid identifier');
  return value;
}

export function createStore({ metrics } = {}) {
  const tenants = new Map();

  // Wrap public calls only, so insert and update do not also count as commits.
  function instrument(name, operation) {
    if (!metrics) return operation;
    return (...args) => {
      const start = performance.now();
      try {
        return operation(...args);
      } catch (error) {
        count(metrics, name + '.errors');
        throw error;
      } finally {
        recordDuration(metrics, name, start);
        count(metrics, name);
      }
    };
  }

  function createOrg({ id = randomUUID(), ...fields } = {}) {
    identifier(id);
    if (tenants.has(id)) throw new Error('Organization already exists');
    const tables = new Map(collections.map(name => [name, new Map()]));
    tables.get('orgs').set(id, structuredClone({ ...fields, id, orgId: id }));
    tenants.set(id, tables);
    return forOrg(id);
  }

  // Only trusted application code selects the scope. Pass this handle downstream.
  function forOrg(orgId) {
    const tables = tenants.get(identifier(orgId));
    if (!tables) throw new Error('Unknown organization');

    function table(name) {
      if (!tables.has(name)) throw new Error('Unknown collection');
      return tables.get(name);
    }

    function get(name, id) {
      return structuredClone(table(name).get(identifier(id)));
    }

    function list(name) {
      return structuredClone([...table(name).values()]);
    }

    // Stage all changes before publishing any of them. No asynchronous transaction gap.
    function commit(changes) {
      const staged = new Map();
      const results = [];
      for (const { op, name, record } of changes) {
        const current = table(name);
        if (name === 'orgs' && op !== 'update') throw new Error('Use createOrg');
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
          throw new TypeError('Expected record');
        }
        const data = structuredClone(record);
        if (data.orgId !== undefined && data.orgId !== orgId) throw new Error('Wrong organization');
        const id = identifier(data.id === undefined && op === 'insert' ? randomUUID() : data.id);
        if (!staged.has(name)) staged.set(name, new Map());
        const writes = staged.get(name);
        const prior = writes.get(id) ?? current.get(id);
        if (op === 'insert') {
          if (prior) throw new Error('Duplicate id');
        } else if (op === 'update') {
          if (!prior) throw new Error('Record not found');
        } else {
          throw new Error('Unknown operation');
        }
        const next = { ...prior, ...data, id, orgId };
        writes.set(id, next);
        results.push(next);
      }
      const copies = structuredClone(results);
      for (const [name, writes] of staged) {
        for (const [id, value] of writes) table(name).set(id, value);
      }
      return copies;
    }

    return Object.freeze({
      orgId,
      get: instrument('store.get', get),
      list: instrument('store.list', list),
      commit: instrument('store.commit', commit),
      insert: instrument('store.insert', (name, record) => commit([{ op: 'insert', name, record }])[0]),
      update: instrument('store.update', (name, record) => commit([{ op: 'update', name, record }])[0]),
    });
  }

  return Object.freeze({
    createOrg: instrument('store.createOrg', createOrg),
    forOrg: instrument('store.forOrg', forOrg),
  });
}
