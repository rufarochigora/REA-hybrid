import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { resolveDbConfig, type DbConfig, type DbTarget } from './dbConfig';

/**
 * Prisma client over the libSQL driver adapter.
 *  - local: node libSQL on a SQLite file (same file `prisma db push` writes: apps/api/prisma/dev.db)
 *  - turso: pure-JS libSQL web client over HTTPS (no native module, so it bundles cleanly on Vercel)
 * DateTime values stay stored as unix-millisecond integers (the representation Prisma's SQLite engine always used),
 * so existing dev.db files keep working unchanged.
 */
export function createPrisma(target?: DbTarget, src: NodeJS.ProcessEnv = process.env): { prisma: PrismaClient; config: DbConfig } {
  const config = resolveDbConfig(src, { target });
  const opts = { timestampFormat: 'unixepoch-ms' as const };
  let adapter;
  if (config.kind === 'turso') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaLibSQL: Web } = require('@prisma/adapter-libsql/web') as typeof import('@prisma/adapter-libsql');
    adapter = new Web({ url: config.url, authToken: config.authToken }, opts);
  } else {
    // Native libSQL is only loaded for local files, never in production.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaLibSQL: Node } = require('@prisma/adapter-libsql') as typeof import('@prisma/adapter-libsql');
    adapter = new Node({ url: config.url }, opts);
  }
  return { prisma: new PrismaClient({ adapter }), config };
}

let instance: PrismaClient | undefined;
const get = () => (instance ??= createPrisma().prisma);

/** Lazy: configuration errors surface on first use with a clear message, not at import time. */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get: (_t, prop) => {
    const v = (get() as unknown as Record<string | symbol, unknown>)[prop];
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(get()) : v;
  },
});
