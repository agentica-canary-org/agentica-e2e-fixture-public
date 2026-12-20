import test from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExport, resolveExportPath, sanitizeExportFilename, validateWebhookUrl } from '../src/files.js';

test('export filenames preserve case and allow up to 120 characters before the extension', () => {
  for (const name of ['1.csv', 'Report_2026-01.PDF', 'a'.repeat(120) + '.json']) {
    assert.equal(sanitizeExportFilename(name), name);
  }
  assert.throws(() => sanitizeExportFilename('a'.repeat(121) + '.csv'), /Invalid export filename/);
});

test('export filenames reject paths, hidden files, reserved names and unsafe characters', () => {
  for (const name of [null, undefined, 42, ['a.csv'], '', '.', '..', '.hidden.csv', '../a.csv',
    'dir/a.csv', 'dir\\a.csv', 'a%2fb.csv', 'a:b.csv', 'a b.csv', 'café.csv', 'a.csv\n',
    'report', 'a.exe', 'a.b.csv', 'CON.csv', 'nul.pdf', 'Com1.json', 'LPT9.csv']) {
    assert.throws(() => sanitizeExportFilename(name), /Invalid export filename/);
  }
});

test('export filenames reject NUL and all other ASCII control characters', () => {
  for (let code = 0; code <= 127; code++) {
    if (code >= 32 && code < 127) continue;
    const name = 'a' + String.fromCharCode(code) + 'b.csv';
    assert.throws(() => sanitizeExportFilename(name), /Invalid export filename/);
  }
});

test('exports reject traversal, symlinks and overwrites', t => {
  const root = mkdtempSync(join(tmpdir(), 'reports-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  closeSync(createExport(root, 'report.csv'));
  assert.throws(() => createExport(root, 'report.csv'), { code: 'EEXIST' });
  symlinkSync('report.csv', join(root, 'link.csv'));
  for (const path of ['../a.csv', '/a.csv', '..\\a.csv', '%2f.csv', 'con.pdf', 'link.csv']) {
    assert.throws(() => resolveExportPath(root, path));
  }
});

const pins = new Map([['hooks.example.com', '93.184.216.34']]);

test('webhook request uses only pinned IP and preserves TLS name', () => {
  const target = validateWebhookUrl('https://hooks.example.com/event?id=1', pins);
  assert.equal(target.path, '/event?id=1');
  assert.equal(target.servername, 'hooks.example.com');
  target.lookup(target.hostname, {}, (err, ip) => {
    assert.ifError(err);
    assert.equal(ip, '93.184.216.34');
  });
});

test('untrusted authorities and internal destinations are denied', () => {
  for (const input of ['http://hooks.example.com', 'https://hooks.example.com.evil.test',
    'https://user@hooks.example.com', 'https://hooks.example.com:444', 'https://[::1]', 'https://127.1']) {
    assert.throws(() => validateWebhookUrl(input, pins));
  }
  for (const ip of ['169.254.169.254', '10.0.0.1', '127.0.0.1', '::1', '192.168.0.1', '172.16.0.1']) {
    assert.throws(() => validateWebhookUrl('https://hooks.example.com', new Map([['hooks.example.com', ip]])));
  }
});
