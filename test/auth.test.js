import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { authorizeResourceAccess, createAuth, requireOrgOwnership, requireRole } from '../src/auth.js';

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

test('admin accesses its own org and a delegated org', () => {
  const { auth, request, repo } = fixture();
  const session = auth.verifySession(request);
  const own = repo.get('users', 'u');
  assert.equal(authorizeResourceAccess(request, session, own), own);

  const delegated = { orgId: 'c' };
  request.headers['x-act-as-org'] = delegated.orgId;
  assert.equal(authorizeResourceAccess(request, session, delegated), delegated);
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
