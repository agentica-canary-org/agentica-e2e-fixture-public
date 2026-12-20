import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

function deny(status = 403) {
  const message = status === 401 ? 'Unauthorized' : 'Forbidden';
  throw Object.assign(new Error(message), { status });
}

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function verifyApiKeyHash(presentedKey, expectedHashHex) {
  if (typeof presentedKey !== 'string' || !presentedKey) return false;
  // Validate the entire digest before decoding because Buffer.from can truncate invalid hex.
  if (typeof expectedHashHex !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedHashHex)) return false;
  const actual = createHash('sha256').update(presentedKey).digest();
  return timingSafeEqual(actual, Buffer.from(expectedHashHex, 'hex'));
}

// Issue only after identity verification. Store token digests and reload roles on each request.
export function createAuth(store, { ttlMs = 3_600_000, now = Date.now } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new RangeError('Invalid session lifetime');
  const sessions = new Map();

  function issueSession(orgId, userId) {
    const user = store.forOrg(orgId).get('users', userId);
    if (!user || user.disabled) deny();
    const token = randomBytes(32).toString('base64url');
    sessions.set(digest(token), { orgId, userId, expiresAt: now() + ttlMs });
    return token;
  }

  function verifySession(request) {
    const header = request?.headers?.authorization;
    const match = typeof header === 'string' && /^Bearer ([\w-]{43})$/i.exec(header);
    if (!match) deny(401);
    const key = digest(match[1]);
    const session = sessions.get(key);
    if (!session || now() >= session.expiresAt) {
      sessions.delete(key);
      deny(401);
    }
    const { orgId, userId } = session;
    const user = store.forOrg(orgId).get('users', userId);
    if (!user || user.disabled) {
      sessions.delete(key);
      deny(401);
    }
    return Object.freeze({ userId, orgId, role: user.role });
  }

  function revokeSession(token) {
    return sessions.delete(digest(token));
  }

  return Object.freeze({ issueSession, verifySession, revokeSession });
}

export function requireOrgOwnership(principal, resource) {
  if (!principal?.orgId || principal.orgId !== resource?.orgId) deny();
  return resource;
}

export function requireRole(principal, ...allowed) {
  if (!principal?.role || !allowed.includes(principal.role)) deny();
  return principal;
}
