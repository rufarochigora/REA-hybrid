import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { createClient as createWebClient } from '@libsql/client/web';
import { resolveDbConfig, type DbConfig, type DbTarget } from './dbConfig';

/** Shared helpers for the db:* maintenance scripts (init, verify, copy, backup). */
export const TABLES = ['User', 'LoginCode', 'Scenario', 'RunResult', 'DesignParams', 'Turbine', 'AuditLog'] as const; // parents before children
export const INIT_SQL_PATH = join(__dirname, '../prisma/sql/init.sql');

export function openClient(target: DbTarget, src: NodeJS.ProcessEnv = process.env): { client: Client; config: DbConfig } {
  const config = resolveDbConfig(src, { target });
  const client = config.kind === 'turso' ? (createWebClient({ url: config.url, authToken: config.authToken }) as unknown as Client) : createClient({ url: config.url });
  return { client, config };
}
export const describe = (c: DbConfig) => (c.kind === 'turso' ? `Turso ${c.host}` : `local SQLite ${c.file}`);

export function initStatements(sql = readFileSync(INIT_SQL_PATH, 'utf8')): string[] {
  return sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean);
}

export async function applyInit(client: Client): Promise<void> {
  await client.batch(initStatements(), 'write'); // IF NOT EXISTS only: never drops or alters data
}

type Cols = Record<string, string[]>;
async function columns(client: Client): Promise<Cols> {
  const out: Cols = {};
  for (const t of TABLES) {
    const r = await client.execute(`PRAGMA table_info("${t}")`);
    out[t] = r.rows.map((row) => String(row.name));
  }
  return out;
}

/** Read-only check that every table/column of the expected schema exists. Returns problems (empty = OK). */
export async function verifySchema(client: Client): Promise<{ problems: string[]; counts: Record<string, number> }> {
  const expected = createClient({ url: ':memory:' });
  await applyInit(expected);
  const want = await columns(expected);
  const have = await columns(client);
  const problems: string[] = [];
  for (const t of TABLES) {
    if (have[t].length === 0) { problems.push(`missing table ${t}`); continue; }
    for (const c of want[t]) if (!have[t].includes(c)) problems.push(`table ${t} is missing column ${c}`);
  }
  const idx = await client.execute(`SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'`);
  const names = new Set(idx.rows.map((r) => String(r.name)));
  for (const n of ['User_email_key', 'LoginCode_userId_idx', 'DesignParams_version_key', 'AuditLog_createdAt_idx']) if (!names.has(n)) problems.push(`missing index ${n}`);
  const counts: Record<string, number> = {};
  for (const t of TABLES) if (have[t].length) counts[t] = Number((await client.execute(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n);
  return { problems, counts };
}

/** Copies rows table by table with INSERT OR IGNORE: existing rows in the target are never overwritten. Raw values are copied as-is. */
export async function copyData(from: Client, to: Client, opts: { dryRun: boolean }): Promise<Record<string, { source: number; inserted: number }>> {
  const report: Record<string, { source: number; inserted: number }> = {};
  for (const t of TABLES) {
    const rows = (await from.execute(`SELECT * FROM "${t}"`)).rows;
    const targetCols = (await to.execute(`PRAGMA table_info("${t}")`)).rows.map((r) => String(r.name));
    let inserted = 0;
    if (!opts.dryRun) {
      for (const row of rows) {
        const cols = targetCols.filter((c) => c in row);
        const sql = `INSERT OR IGNORE INTO "${t}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
        const r = await to.execute({ sql, args: cols.map((c) => row[c] as never) });
        inserted += r.rowsAffected;
      }
    }
    report[t] = { source: rows.length, inserted };
  }
  return report;
}
