import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { createAuth, requireOrgOwnership, requireRole, verifyApiKeyHash } from '../src/auth.js';

const abcHash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

test('API keys match the SHA-256 digest exactly regardless of hex case', () => {
  assert.equal(verifyApiKeyHash('abc', abcHash), true);
  assert.equal(verifyApiKeyHash('abc', abcHash.toUpperCase()), true);
  for (const key of ['abd', 'ABC', 'abc ', 'ab', null, undefined, 123, Buffer.from('abc')]) {
    assert.equal(verifyApiKeyHash(key, abcHash), false);
  }
  const emptyHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.equal(verifyApiKeyHash('', emptyHash), false);
});

test('malformed API key digests fail closed without throwing', () => {
  for (const hash of [null, undefined, 42, [abcHash], '', abcHash.slice(2), abcHash.slice(1),
    abcHash + '0', abcHash + '00', abcHash + 'zz', 'g' + abcHash.slice(1), abcHash + '\n']) {
    assert.equal(verifyApiKeyHash('abc', hash), false);
  }
});

function fixture(now = Date.now) {
  const store = createStore();
  const repo = store.createOrg({ id: 'a' });
  repo.insert('users', { id: 'u', role: 'admin' });
  const auth = createAuth(store, { now, ttlMs: 10000 });
  const token = auth.issueSession('a', 'u');
  const request = { headers: { authorization: 'Bearer ' + token }, orgId: 'b' };
  return { repo, auth, token, request };
}

test('session ignores request org and reloads role and disabled flag', () => {
  const { repo, auth, request } = fixture();
  assert.equal(auth.verifySession(request).orgId, 'a');
  repo.update('users', { id: 'u', role: 'reader' });
  assert.equal(auth.verifySession(request).role, 'reader');
  repo.update('users', { id: 'u', disabled: true });
  assert.throws(() => auth.verifySession(request), { status: 401 });
});

test('missing, expired and revoked sessions fail closed', () => {
  let time = 0;
  const { auth, request } = fixture(() => time);
  assert.throws(() => auth.verifySession({}), { status: 401 });
  time = 10000;
  assert.throws(() => auth.verifySession(request), { status: 401 });
  const other = fixture();
  other.auth.revokeSession(other.token);
  assert.throws(() => other.auth.verifySession(other.request), { status: 401 });
});

test('ownership and role guards are independent', () => {
  const { auth, request, repo } = fixture();
  const principal = auth.verifySession(request);
  assert.equal(requireRole(principal, 'admin'), principal);
  assert.equal(requireOrgOwnership(principal, repo.get('users', 'u')).id, 'u');
  assert.throws(() => requireRole(principal, 'owner'), { status: 403 });
  assert.throws(() => requireOrgOwnership(principal, { orgId: 'b' }), { status: 403 });
  assert.throws(() => requireOrgOwnership({}, {}), { status: 403 });
});
