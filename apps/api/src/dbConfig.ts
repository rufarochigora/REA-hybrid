import { resolve } from 'node:path';

/**
 * Decides WHICH database the app talks to. Pure function (no I/O) so it is unit-tested.
 *
 *  - production (NODE_ENV=production or running on Vercel)  -> Turso, always. Never a local file.
 *  - development / test                                      -> local SQLite file from DATABASE_URL (default file:./dev.db),
 *                                                               even if TURSO_* variables happen to be set in the shell.
 *  - scripts can force a target explicitly with `--turso` (they pass target: 'turso').
 *
 * Error messages never contain the auth token.
 */
export type DbTarget = 'local' | 'turso';
export type DbConfig =
  | { kind: 'local'; url: string; file: string }
  | { kind: 'turso'; url: string; authToken: string | undefined; host: string };

/** Directory of schema.prisma. Prisma resolves `file:./x.db` relative to it; we keep that rule so existing dev.db files are found. */
export const PRISMA_DIR = resolve(__dirname, '../prisma');

export const isProduction = (src: NodeJS.ProcessEnv) => src.NODE_ENV === 'production' || !!src.VERCEL;

export function resolveDbConfig(src: NodeJS.ProcessEnv, opts: { target?: DbTarget } = {}): DbConfig {
  const prod = isProduction(src);
  const target: DbTarget = opts.target ?? (prod ? 'turso' : 'local');

  if (target === 'turso') {
    const url = (src.TURSO_DATABASE_URL ?? '').trim();
    const authToken = (src.TURSO_AUTH_TOKEN ?? '').trim() || undefined;
    if (!url) {
      throw new Error('TURSO_DATABASE_URL is not set. Production requires a Turso database (see docs/setup/04-database.md). It will not fall back to a local SQLite file.');
    }
    if (!/^(libsql|https|wss):\/\//.test(url) && !(!prod && /^(http|ws):\/\//.test(url))) {
      throw new Error('TURSO_DATABASE_URL must look like libsql://<database>-<org>.turso.io');
    }
    if (!authToken) throw new Error('TURSO_AUTH_TOKEN is not set (create one with `turso db tokens create <database>`).');
    let host = '';
    try { host = new URL(url.replace(/^libsql:/, 'https:')).host; } catch { throw new Error('TURSO_DATABASE_URL is not a valid URL.'); }
    return { kind: 'turso', url, authToken, host };
  }

  if (prod) throw new Error('Refusing to use a local SQLite file in production. Configure TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.');
  const raw = (src.DATABASE_URL ?? '').trim() || 'file:./dev.db';
  if (!raw.startsWith('file:')) {
    throw new Error(`DATABASE_URL must be a SQLite file URL such as file:./dev.db for local development (PostgreSQL is no longer supported). Got a "${raw.split(':')[0]}:" URL.`);
  }
  const rel = raw.slice('file:'.length).replace(/^\/\//, '');
  const file = resolve(PRISMA_DIR, rel); // same base directory Prisma used, so no accidental second database
  return { kind: 'local', url: `file:${file.replace(/\\/g, '/')}`, file };
}
