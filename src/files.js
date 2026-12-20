import { constants, lstatSync, openSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isIPv4 } from 'node:net';
import { URL } from 'node:url';

export function sanitizeExportFilename(name) {
  if (typeof name !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,119}\.(csv|json|pdf)$/i.test(name) ||
      /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) {
    throw new Error('Invalid export filename');
  }
  return name;
}

// Each tenant has a trusted, server-owned directory. Accept one portable filename.
export function resolveExportPath(root, filename) {
  const safeName = sanitizeExportFilename(filename);
  const directory = realpathSync(root);
  if (!lstatSync(directory).isDirectory()) throw new Error('Invalid export directory');
  const path = join(directory, safeName);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Unsafe export target');
  return path;
}

// Exclusive creation also protects against a symlink appearing after validation.
export function createExport(root, filename) {
  const path = resolveExportPath(root, filename);
  return openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
}

function publicIPv4(address) {
  if (!isIPv4(address)) return false;
  const [a, b, c] = address.split('.').map(Number);
  if ([0, 10, 127].includes(a) || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && [0, 2].includes(c)) || (b === 88 && c === 99))) return false;
  if (a === 198 && ([18, 19].includes(b) || (b === 51 && c === 100))) return false;
  return !(a === 203 && b === 0 && c === 113);
}

// Server configuration maps exact trusted hostnames to pinned public IPv4 addresses.
// Pass the result directly to https.request. Do not follow redirects.
export function validateWebhookUrl(input, destinations) {
  if (typeof input !== 'string' || !/^https:\/\//i.test(input) || /[\s\\]/.test(input)) {
    throw new Error('Invalid webhook URL');
  }
  const url = new URL(input);
  const host = url.hostname;
  const address = destinations.get(host);
  if (url.username || url.password || url.port || url.hash ||
      !host.includes('.') || isIPv4(host) || !/^[a-z0-9.-]+$/.test(host) ||
      host.endsWith('.localhost') || host.endsWith('.local') || !publicIPv4(address)) {
    throw new Error('Untrusted webhook destination');
  }
  return Object.freeze({
    protocol: 'https:',
    hostname: host,
    servername: host,
    path: url.pathname + url.search,
    agent: false,
    family: 4,
    lookup(name, options, callback) {
      if (name !== host) return callback(new Error('Unexpected host'));
      if (options.all) return callback(null, [{ address, family: 4 }]);
      callback(null, address, 4);
    },
  });
}
