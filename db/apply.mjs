// Applies db/schema.sql and then every db/migrations/*.sql in name order to a fresh
// in-memory SQLite database (node:sqlite, Node >= 22), then prints the invoices table.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dbDir = dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(join(dbDir, 'schema.sql'), 'utf8'));
const migDir = join(dbDir, 'migrations');
const files = existsSync(migDir) ? readdirSync(migDir).filter(f => f.endsWith('.sql')).sort() : [];
for (const f of files) {
  try {
    db.exec(readFileSync(join(migDir, f), 'utf8'));
    console.log('applied ' + f);
  } catch (e) {
    console.error('migration failed ' + f + ': ' + e.message);
    process.exitCode = 1;
  }
}
const rows = db.prepare('SELECT * FROM invoices ORDER BY id').all();
console.log('invoices rows: ' + rows.length);
for (const r of rows) console.log(JSON.stringify(r));
