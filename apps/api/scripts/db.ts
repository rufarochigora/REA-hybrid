import 'dotenv/config';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { applyInit, copyData, describe, openClient, verifySchema } from '../src/dbTools';
import type { DbTarget } from '../src/dbConfig';

/**
 * Database maintenance. Usage (from apps/api):  tsx scripts/db.ts <command> [--turso] [options]
 *   init                 create missing tables/indexes (idempotent, never drops)
 *   verify               read-only schema check + row counts
 *   backup               copy all rows into backups/<name>-<timestamp>.db (a plain SQLite file)
 *   copy --from <file> [--yes]   copy rows from a local SQLite file into the target (dry run unless --yes; never overwrites)
 * Without --turso the target is the local SQLite file (DATABASE_URL). With --turso it is TURSO_DATABASE_URL.
 */
const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n: string) => args.includes(n);
const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const target: DbTarget = flag('--turso') ? 'turso' : 'local';

async function main() {
  const { client, config } = openClient(target);
  console.log(`Target: ${describe(config)}`);
  if (cmd === 'init') {
    await applyInit(client);
    const { problems, counts } = await verifySchema(client);
    console.log('Schema applied (existing data untouched). Row counts:', counts);
    if (problems.length) throw new Error(`Schema problems: ${problems.join('; ')}`);
  } else if (cmd === 'verify') {
    const { problems, counts } = await verifySchema(client);
    console.log('Row counts:', counts);
    if (problems.length) { console.error(`PROBLEMS:\n - ${problems.join('\n - ')}\nRun the init command to create what is missing.`); process.exitCode = 1; } else console.log('OK: all tables, columns and indexes present.');
  } else if (cmd === 'backup') {
    const dir = resolve(__dirname, '../backups'); mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = resolve(dir, `${target === 'turso' ? 'turso' : 'local'}-${stamp}.db`);
    const dest = createClient({ url: `file:${file.replace(/\\/g, '/')}` });
    await applyInit(dest);
    const r = await copyData(client, dest, { dryRun: false });
    console.log(`Backup written to ${file}`, r);
    console.log('This file contains user e-mail addresses: keep it private (backups/ is git-ignored).');
  } else if (cmd === 'copy') {
    const from = opt('--from');
    if (!from || !existsSync(resolve(from))) throw new Error('Give an existing SQLite file: --from <path>');
    if (target !== 'turso' && !flag('--allow-local-target')) throw new Error('copy writes into Turso: add --turso (or --allow-local-target for a test copy).');
    const src = createClient({ url: `file:${resolve(from).replace(/\\/g, '/')}` });
    const dry = !flag('--yes');
    const r = await copyData(src, client, { dryRun: dry });
    console.log(dry ? 'DRY RUN (nothing written). Re-run with --yes to copy:' : 'Copied (rows that already existed were skipped):', r);
  } else {
    throw new Error('Unknown command. Use: init | verify | backup | copy');
  }
}
main().catch((e) => { console.error(`Error: ${(e as Error).message}`); process.exit(1); });
