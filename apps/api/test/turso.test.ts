/**
 * Database + storage + auth-rule tests. They run against a throwaway local SQLite file through the same libSQL
 * driver adapter used for Turso. A real remote Turso connection is NOT covered here (needs credentials): see
 * docs/setup/04-database.md "Verify the deployment".
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { defaultDesign } from '@hybrid/sim-core';
import { resolveDbConfig } from '../src/dbConfig';
import { loadEnv } from '../src/env';
import { TABLES, applyInit, copyData, verifySchema } from '../src/dbTools';
import type { Mailer } from '../src/mail';

const dir = mkdtempSync(join(tmpdir(), 'hybrid-turso-'));
const dbFile = join(dir, 'test.db');
process.env.DATABASE_URL = `file:${dbFile}`;
const base = { SESSION_SECRET: 'x'.repeat(40) } as NodeJS.ProcessEnv;
// Windows keeps the SQLite file locked until the driver is garbage collected: retry, and never fail the suite on cleanup
afterAll(() => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* temp dir is cleaned by the OS */ }
});

describe('database selection', () => {
  it('uses a local file in development and resolves it relative to prisma/ (no second database)', () => {
    const c = resolveDbConfig({ NODE_ENV: 'development' } as NodeJS.ProcessEnv);
    expect(c.kind).toBe('local');
    expect(c.kind === 'local' && c.file.replace(/\\/g, '/')).toMatch(/apps\/api\/prisma\/dev\.db$/);
  });
  it('ignores Turso variables in development', () => {
    expect(resolveDbConfig({ NODE_ENV: 'development', TURSO_DATABASE_URL: 'libsql://x.turso.io', TURSO_AUTH_TOKEN: 't' } as NodeJS.ProcessEnv).kind).toBe('local');
  });
  it('production without Turso credentials is a clear error, never a local file', () => {
    expect(() => resolveDbConfig({ NODE_ENV: 'production', DATABASE_URL: 'file:./dev.db' } as NodeJS.ProcessEnv)).toThrow(/TURSO_DATABASE_URL is not set/);
    expect(() => resolveDbConfig({ VERCEL: '1' } as NodeJS.ProcessEnv)).toThrow(/TURSO_DATABASE_URL/);
    expect(() => resolveDbConfig({ NODE_ENV: 'production', TURSO_DATABASE_URL: 'libsql://x.turso.io' } as NodeJS.ProcessEnv)).toThrow(/TURSO_AUTH_TOKEN/);
    expect(() => resolveDbConfig({ NODE_ENV: 'production' } as NodeJS.ProcessEnv, { target: 'local' })).toThrow(/Refusing/);
  });
  it('accepts valid Turso settings and never echoes the token in errors', () => {
    const c = resolveDbConfig({ NODE_ENV: 'production', TURSO_DATABASE_URL: 'libsql://db-org.turso.io', TURSO_AUTH_TOKEN: 'SECRET-TOKEN' } as NodeJS.ProcessEnv);
    expect(c.kind).toBe('turso');
    try { resolveDbConfig({ NODE_ENV: 'production', TURSO_DATABASE_URL: 'postgres://nope', TURSO_AUTH_TOKEN: 'SECRET-TOKEN' } as NodeJS.ProcessEnv); } catch (e) { expect((e as Error).message).not.toContain('SECRET-TOKEN'); }
  });
  it('rejects a PostgreSQL DATABASE_URL locally', () => {
    expect(() => resolveDbConfig({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u@h/db' } as NodeJS.ProcessEnv)).toThrow(/SQLite file/);
  });
  it('loadEnv enforces production database, blob storage on Vercel and keeps demo mode off', () => {
    const prod = { ...base, NODE_ENV: 'production', SMTP_HOST: 'smtp.gmail.com' } as NodeJS.ProcessEnv;
    expect(() => loadEnv(prod)).toThrow(/TURSO_DATABASE_URL/);
    const ok = { ...prod, TURSO_DATABASE_URL: 'libsql://db-org.turso.io', TURSO_AUTH_TOKEN: 't' } as NodeJS.ProcessEnv;
    expect(() => loadEnv({ ...ok, DEMO_MODE: 'true' } as NodeJS.ProcessEnv)).toThrow(/DEMO_MODE/);
    expect(() => loadEnv({ ...ok, VERCEL: '1' } as NodeJS.ProcessEnv)).toThrow(/BLOB_READ_WRITE_TOKEN/);
    const v = loadEnv({ ...ok, VERCEL: '1', BLOB_READ_WRITE_TOKEN: 'b' } as NodeJS.ProcessEnv);
    expect(v.TRUST_PROXY).toBe(true);
  });
});

describe('init.sql', () => {
  it('matches schema.prisma (models, columns, nullability, defaults, indexes)', async () => {
    const schema = readFileSync(join(__dirname, '../prisma/schema.prisma'), 'utf8');
    const mem = createClient({ url: ':memory:' });
    await applyInit(mem);
    const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
    expect(models.map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    for (const [, name, body] of models) {
      const fields = body.split('\n').map((l) => l.trim()).filter((l) => /^\w+\s+(String|Int|Boolean|DateTime)\??/.test(l));
      const info = (await mem.execute(`PRAGMA table_info("${name}")`)).rows;
      expect(info.map((r) => r.name).sort(), name).toEqual(fields.map((f) => f.split(/\s+/)[0]).sort());
      for (const f of fields) {
        const [col, type] = f.split(/\s+/);
        const row = info.find((r) => r.name === col)!;
        expect(Boolean(row.notnull), `${name}.${col} nullability`).toBe(!type.endsWith('?'));
        expect(String(row.type), `${name}.${col} type`).toBe({ String: 'TEXT', Int: 'INTEGER', Boolean: 'BOOLEAN', DateTime: 'DATETIME' }[type.replace('?', '') as 'String']);
      }
    }
    const idx = (await mem.execute(`SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'`)).rows.map((r) => r.name);
    expect(idx.sort()).toEqual(['AuditLog_createdAt_idx', 'DesignParams_version_key', 'LoginCode_userId_idx', 'User_email_key']);
  });
  it('is idempotent and never touches existing rows', async () => {
    const c = createClient({ url: `file:${join(dir, 'idem.db')}` });
    await applyInit(c);
    await c.execute({ sql: 'INSERT INTO "DesignParams" (id,version,paramsJson,editedById,createdAt) VALUES (?,?,?,?,?)', args: ['d1', 1, '{}', 'u', 1700000000000] });
    await applyInit(c);
    await applyInit(c);
    expect((await c.execute('SELECT COUNT(*) n FROM "DesignParams"')).rows[0].n).toBe(1);
    const v = await verifySchema(c);
    expect(v.problems).toEqual([]);
  });
  it('verify reports a missing table/column', async () => {
    const c = createClient({ url: ':memory:' });
    await c.execute('CREATE TABLE "User" ("id" TEXT PRIMARY KEY)');
    const v = await verifySchema(c);
    expect(v.problems.join(' ')).toMatch(/missing column email/);
    expect(v.problems.join(' ')).toMatch(/missing table Scenario/);
  });
});

describe('copy (migrate existing SQLite data) never overwrites', () => {
  it('dry run writes nothing; real copy skips rows that already exist', async () => {
    const src = createClient({ url: `file:${join(dir, 'src.db')}` });
    const dst = createClient({ url: `file:${join(dir, 'dst.db')}` });
    await applyInit(src); await applyInit(dst);
    const u = (id: string, name: string) => ({ sql: 'INSERT INTO "User" (id,email,name,roleLabel,active,createdAt) VALUES (?,?,?,?,1,1700000000000)', args: [id, `${id}@x.com`, name, 'eng'] });
    await src.execute(u('a', 'from-source')); await src.execute(u('b', 'new'));
    await dst.execute(u('a', 'PRODUCTION-VALUE'));
    expect((await copyData(src, dst, { dryRun: true })).User).toEqual({ source: 2, inserted: 0 });
    expect((await dst.execute('SELECT COUNT(*) n FROM "User"')).rows[0].n).toBe(1);
    expect((await copyData(src, dst, { dryRun: false })).User).toEqual({ source: 2, inserted: 1 });
    const rows = (await dst.execute('SELECT id,name FROM "User" ORDER BY id')).rows;
    expect(rows.map((r) => [r.id, r.name])).toEqual([['a', 'PRODUCTION-VALUE'], ['b', 'new']]);
  });
});

describe('Prisma over the libSQL adapter (same path Turso uses)', () => {
  let prisma: typeof import('../src/db').prisma;
  beforeAll(async () => {
    await applyInit(createClient({ url: `file:${dbFile}` }));
    prisma = (await import('../src/db')).prisma;
  });

  it('creates, reads and updates a record; DateTime stays an integer in the file', async () => {
    const u = await prisma.user.create({ data: { email: 'a@x.com', name: 'A', roleLabel: 'eng' } });
    expect((await prisma.user.findUnique({ where: { email: 'a@x.com' } }))?.name).toBe('A');
    await prisma.user.update({ where: { id: u.id }, data: { name: 'B', lastLoginAt: new Date(1700000000000) } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).lastLoginAt?.getTime()).toBe(1700000000000);
    const raw = await createClient({ url: `file:${dbFile}` }).execute({ sql: 'SELECT typeof(createdAt) t, lastLoginAt FROM "User" WHERE id=?', args: [u.id] });
    expect(raw.rows[0].t).toBe('integer');
    expect(raw.rows[0].lastLoginAt).toBe(1700000000000);
  });

  it('reads rows written in the legacy representation (unix-ms integers)', async () => {
    await createClient({ url: `file:${dbFile}` }).execute({ sql: 'INSERT INTO "User" (id,email,name,roleLabel,active,createdAt) VALUES (?,?,?,?,1,?)', args: ['legacy', 'legacy@x.com', 'L', 'eng', 1700000000000] });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: 'legacy' } });
    expect(u.createdAt.toISOString()).toBe('2023-11-14T22:13:20.000Z');
    expect(await prisma.user.count({ where: { createdAt: { lt: new Date(1800000000000) } } })).toBeGreaterThan(0);
  });

  it('stores scenarios, runs, turbines, audit logs and keeps design versions', async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: 'a@x.com' } });
    const sc = await prisma.scenario.create({ data: { ownerId: owner.id, name: 's', paramsJson: '{"k":1}', seed: 7 } });
    const run = await prisma.runResult.create({ data: { scenarioId: sc.id, paramsJson: sc.paramsJson, summaryJson: '{"x":2}', seriesBlobRef: 'blob:series/r.csv' } });
    expect((await prisma.runResult.findUniqueOrThrow({ where: { id: run.id } })).summaryJson).toBe('{"x":2}');
    const t = await prisma.turbine.create({ data: { name: 'T', archetype: 'a', paramsJson: '{}', curveCsvRef: null, createdById: owner.id } });
    expect((await prisma.turbine.findUniqueOrThrow({ where: { id: t.id } })).isAssumed).toBe(true);
    await prisma.auditLog.create({ data: { userId: owner.id, action: 'test' } });
    expect(await prisma.auditLog.count({ where: { action: 'test' } })).toBe(1);
    const d1 = await prisma.designParams.create({ data: { version: 1, paramsJson: JSON.stringify(defaultDesign()), editedById: owner.id } });
    await prisma.designParams.create({ data: { version: 2, paramsJson: '{}', editedById: owner.id } });
    expect((await prisma.designParams.findUniqueOrThrow({ where: { id: d1.id } })).paramsJson).toBe(JSON.stringify(defaultDesign())); // v1 untouched
    await expect(prisma.designParams.create({ data: { version: 2, paramsJson: '{}', editedById: owner.id } })).rejects.toThrow(); // unique version
    await prisma.scenario.delete({ where: { id: sc.id } });
    expect((await prisma.runResult.findUniqueOrThrow({ where: { id: run.id } })).scenarioId).toBeNull(); // ON DELETE SET NULL
  });

  it('seed logic does not duplicate users or overwrite design versions', async () => {
    const before = await prisma.user.count();
    for (let i = 0; i < 2; i++) await prisma.user.upsert({ where: { email: 'a@x.com' }, update: {}, create: { email: 'a@x.com', name: 'A', roleLabel: 'eng' } });
    expect(await prisma.user.count()).toBe(before);
  });
});

describe('email one-time-code rules (stored in the database)', () => {
  const env = loadEnv({ ...base, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
  let sent: string[] = [];
  const mailer: Mailer = { async send(_to, _s, text) { sent.push(/\b(\d{6})\b/.exec(text)![1]); } };
  let provider: import('../src/auth/emailCode').EmailCodeProvider;
  let prisma: typeof import('../src/db').prisma;
  const flush = () => new Promise((r) => setTimeout(r, 20));
  beforeAll(async () => {
    prisma = (await import('../src/db')).prisma;
    provider = new (await import('../src/auth/emailCode')).EmailCodeProvider(env, mailer);
    await prisma.user.create({ data: { email: 'ok@x.com', name: 'ok', roleLabel: 'eng' } });
  });

  it('works once, then the code is spent; unknown addresses get nothing', async () => {
    sent = [];
    await provider.begin('ok@x.com'); await provider.begin('nobody@x.com'); await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^\d{6}$/);
    expect(await provider.complete('ok@x.com', sent[0])).toBeTruthy();
    expect(await provider.complete('ok@x.com', sent[0])).toBeNull();
  });
  it('a newer code invalidates the older one', async () => {
    sent = [];
    await provider.begin('ok@x.com'); await flush(); const first = sent[0];
    await provider.begin('ok@x.com'); await flush(); const second = sent[1];
    expect(await provider.complete('ok@x.com', first)).toBeNull();
    expect(await provider.complete('ok@x.com', second)).toBeTruthy();
  });
  it('is invalidated after five wrong guesses', async () => {
    sent = [];
    await provider.begin('ok@x.com'); await flush(); const code = sent[0];
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect(await provider.complete('ok@x.com', wrong)).toBeNull();
    expect(await provider.complete('ok@x.com', code)).toBeNull();
  });
  it('expires after 10 minutes', async () => {
    sent = [];
    await provider.begin('ok@x.com'); await flush();
    const row = await prisma.loginCode.findFirstOrThrow({ where: { usedAt: null }, orderBy: { createdAt: 'desc' } });
    await prisma.loginCode.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await provider.complete('ok@x.com', sent[0])).toBeNull();
  });
  it('inactive users get no code', async () => {
    await prisma.user.create({ data: { email: 'off@x.com', name: 'off', roleLabel: 'eng', active: false } });
    sent = [];
    await provider.begin('off@x.com'); await flush();
    expect(sent).toHaveLength(0);
  });
  it('database-backed cap: at most 5 codes per address per 15 minutes, same neutral outcome', async () => {
    await prisma.user.create({ data: { email: 'cap@x.com', name: 'cap', roleLabel: 'eng' } });
    sent = [];
    for (let i = 0; i < 8; i++) await provider.begin('cap@x.com');
    await flush();
    expect(sent).toHaveLength(5);
  });
});

describe('CSV storage', () => {
  const dataDir = join(dir, 'data');
  const env = loadEnv({ ...base, NODE_ENV: 'test', DATA_DIR: dataDir } as NodeJS.ProcessEnv);
  const read = async (s: NodeJS.ReadableStream | null) => { if (!s) return null; let t = ''; for await (const c of s) t += c; return t; };

  it('local: saves, reads back, never overwrites, 404s on missing, cannot escape the folder', async () => {
    const { saveSeries, readSeries } = await import('../src/storage');
    const ref = await saveSeries(env, 'run1', 'a,b\n1,2\n');
    expect(existsSync(ref)).toBe(true);
    expect(await read(await readSeries(env, ref))).toBe('a,b\n1,2\n');
    await expect(saveSeries(env, 'run1', 'other')).rejects.toThrow();
    expect(await readSeries(env, join(dataDir, 'series', 'nope.csv'))).toBeNull();
    expect(await readSeries(env, 'pending')).toBeNull();
    expect(await readSeries(env, '/etc/passwd')).toBeNull();
  });

  it('blob: stores privately under series/<id>.csv, reads back, handles missing and failures (mocked SDK)', async () => {
    const store = new Map<string, string>();
    const calls: unknown[] = [];
    vi.doMock('@vercel/blob', () => ({
      put: async (p: string, body: string, o: Record<string, unknown>) => { calls.push(o); if (p === 'series/boom.csv') throw Object.assign(new Error('suspended'), { name: 'BlobStoreSuspendedError' }); store.set(p, body); return { pathname: p }; },
      get: async (p: string) => (store.has(p) ? { statusCode: 200, stream: new Response(store.get(p)).body } : null),
    }));
    vi.resetModules();
    const { saveSeries, readSeries, StorageError } = await import('../src/storage');
    const benv = loadEnv({ ...base, NODE_ENV: 'test', BLOB_READ_WRITE_TOKEN: 'tok' } as NodeJS.ProcessEnv);
    const ref = await saveSeries(benv, 'r9', 'x\n1\n');
    expect(ref).toBe('blob:series/r9.csv');
    expect(calls[0]).toMatchObject({ access: 'private', addRandomSuffix: false, allowOverwrite: false });
    expect(await read(await readSeries(benv, ref))).toBe('x\n1\n');
    expect(await readSeries(benv, 'blob:series/missing.csv')).toBeNull();
    await expect(saveSeries(benv, 'boom', 'x')).rejects.toBeInstanceOf(StorageError);
    vi.doUnmock('@vercel/blob');
  });
});
