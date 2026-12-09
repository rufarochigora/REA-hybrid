/**
 * Integration tests: need a database. Run `npm run db:setup` first (uses DATABASE_URL, see .env).
 * They use the real Prisma client against a throwaway SQLite file: set DATABASE_URL="file:./test.db"
 * and run `npm run db:init` in apps/api first.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { defaultDesign, defaultParams } from '@hybrid/sim-core';
import { createApp } from '../src/app';
import { createPrisma } from '../src/db';
import { loadEnv } from '../src/env';

const env = loadEnv({ SESSION_SECRET: 'integration-secret-integration-secret', NODE_ENV: 'test', DEMO_MODE: 'true', WEB_ORIGIN: 'http://localhost:5173', DATA_DIR: './data-test', DATABASE_URL: process.env.DATABASE_URL ?? 'file:./test.db' } as NodeJS.ProcessEnv);
const app = createApp(env);
const { prisma } = createPrisma();
const ALLOWED = 'chigorarufaro@gmail.com';

async function login() {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/demo-login').send({ email: ALLOWED });
  expect(r.status).toBe(200);
  const me = await agent.get('/api/me');
  return { agent, csrf: me.body.csrfToken as string };
}

beforeAll(async () => {
  await prisma.user.upsert({ where: { email: ALLOWED }, update: { active: true }, create: { email: ALLOWED, name: 't', roleLabel: 'engineer' } });
  await prisma.user.upsert({ where: { email: 'other@rea.co.zw' }, update: { active: true }, create: { email: 'other@rea.co.zw', name: 'o', roleLabel: 'engineer' } });
});

describe('auth', () => {
  it('gives the same response for known and unknown emails (does not reveal the allow-list)', async () => {
    const a = await request(app).post('/api/auth/request-code').send({ email: ALLOWED });
    const b = await request(app).post('/api/auth/request-code').send({ email: 'stranger@example.com' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
  });
  it('rejects unknown emails at verification and cannot self-register', async () => {
    const r = await request(app).post('/api/auth/verify-code').send({ email: 'stranger@example.com', code: '123456' });
    expect(r.status).toBe(401);
    const demo = await request(app).post('/api/auth/demo-login').send({ email: 'stranger@example.com' });
    expect(demo.status).toBe(401);
  });
  it('requires a session for every protected route', async () => {
    for (const path of ['/api/me', '/api/scenarios', '/api/users', '/api/audit', '/api/design-params', '/api/turbines']) {
      expect((await request(app).get(path)).status).toBe(401);
    }
  });
  it('ingestion is disabled by default', async () => {
    const r = await request(app).post('/api/ingest/telemetry').send({ timestamp: 'x', v_bat: 12, i_pv: 1, i_wind: 1, i_bat: 1, i_load: 1 });
    expect(r.status).toBe(404);
  });
});

describe('csrf and origin', () => {
  it('blocks state-changing calls without the CSRF token or from another origin', async () => {
    const { agent, csrf } = await login();
    const body = { name: 'x', description: '', params: defaultParams() };
    expect((await agent.post('/api/scenarios').send(body)).status).toBe(403);
    expect((await agent.post('/api/scenarios').set('Origin', 'http://evil.test').set('x-csrf-token', csrf).send(body)).status).toBe(403);
    expect((await agent.post('/api/scenarios').set('x-csrf-token', csrf).send(body)).status).toBe(201);
  });
});

describe('scenario lifecycle', () => {
  it('saves, runs, exports CSV and PDF, locks as reference, audits', async () => {
    const { agent, csrf } = await login();
    const p = defaultParams();
    p.scenario.days = 2; p.scenario.stepMin = 60;
    const s = await agent.post('/api/scenarios').set('x-csrf-token', csrf).send({ name: 'it', description: '', params: p });
    expect(s.status).toBe(201);
    const run = await agent.post(`/api/scenarios/${s.body.id}/run`).set('x-csrf-token', csrf);
    expect(run.status).toBe(201);
    expect(run.body.simulated).toBe(true);
    const csv = await agent.get(`/api/runs/${run.body.runId}/series.csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('SIMULATION');
    const pdf = await agent.get(`/api/reports/${run.body.runId}.pdf`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((await agent.patch(`/api/scenarios/${s.body.id}`).set('x-csrf-token', csrf).send({ isReference: true })).status).toBe(200);
    expect((await agent.delete(`/api/scenarios/${s.body.id}`).set('x-csrf-token', csrf)).status).toBe(409);
    const audit = await agent.get('/api/audit');
    const actions = (audit.body as { action: string }[]).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.login_demo', 'scenario.save', 'scenario.run', 'scenario.lock_reference', 'export.csv', 'export.pdf']));
  });
  it('rejects invalid parameters', async () => {
    const { agent, csrf } = await login();
    const p = defaultParams();
    p.scenario.days = 400;
    expect((await agent.post('/api/scenarios').set('x-csrf-token', csrf).send({ name: 'bad', params: p })).status).toBe(400);
  });
});

describe('design parameters keep history', () => {
  it('creates a new version on every save and validates', async () => {
    const { agent, csrf } = await login();
    const d = defaultDesign();
    const a = await agent.post('/api/design-params').set('x-csrf-token', csrf).send({ params: d, note: 'a' });
    const b = await agent.post('/api/design-params').set('x-csrf-token', csrf).send({ params: d, note: 'b' });
    expect(b.body.version).toBe(a.body.version + 1);
    d.battery.lvdCloseV = 10;
    expect((await agent.post('/api/design-params').set('x-csrf-token', csrf).send({ params: d })).status).toBe(400);
  });
});

describe('users', () => {
  it('any signed-in user can add and deactivate users, audited', async () => {
    const { agent, csrf } = await login();
    const add = await agent.post('/api/users').set('x-csrf-token', csrf).send({ email: 'new.user@rea.co.zw', name: 'New', roleLabel: 'engineer' });
    expect(add.status).toBe(201);
    const off = await agent.patch(`/api/users/${add.body.id}`).set('x-csrf-token', csrf).send({ active: false });
    expect(off.body.active).toBe(false);
  });
});
