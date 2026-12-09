import { Router } from 'express';
import { z } from 'zod';
import { defaultDesign, energySweep, runTurbineComparison, type SimParams, type TurbineSpec } from '@hybrid/sim-core';
import { audit } from '../audit';
import { prisma } from '../db';
import type { Env } from '../env';
import { ah, idParam, need, requireAuth, validate } from '../middleware';
import { designSchema, paramsSchema, turbineSpecSchema } from '../schemas';
import { safeEqual } from '../session';

export function designRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  r.get('/', need('design:read'), ah(async (req, res) => {
    const rows = await prisma.designParams.findMany({ orderBy: { version: 'desc' }, take: req.query.all ? 200 : 1 });
    res.json(rows.map((x) => ({ id: x.id, version: x.version, note: x.note, editedById: x.editedById, createdAt: x.createdAt, params: JSON.parse(x.paramsJson) as unknown })));
  }));
  // Versions are never overwritten: every save is a new row.
  r.post('/', need('design:write'), validate(z.object({ params: designSchema, note: z.string().max(300).default('') })), ah(async (req, res) => {
    const { params, note } = req.body as { params: Record<string, unknown>; note: string };
    const last = await prisma.designParams.findFirst({ orderBy: { version: 'desc' } });
    const row = await prisma.designParams.create({ data: { version: (last?.version ?? 0) + 1, paramsJson: JSON.stringify(params), note, editedById: req.user!.id } });
    await audit(req, req.user!.id, 'design.save', 'design', row.id, { version: row.version, note });
    res.status(201).json({ id: row.id, version: row.version });
  }));
  r.post('/reset', need('design:write'), ah(async (req, res) => {
    const last = await prisma.designParams.findFirst({ orderBy: { version: 'desc' } });
    const row = await prisma.designParams.create({ data: { version: (last?.version ?? 0) + 1, paramsJson: JSON.stringify(defaultDesign()), note: 'Reset to proposal defaults', editedById: req.user!.id } });
    await audit(req, req.user!.id, 'design.reset', 'design', row.id, { version: row.version });
    res.status(201).json({ id: row.id, version: row.version });
  }));
  return r;
}

const turbineBody = z.object({ name: z.string().trim().min(1).max(80), archetype: z.string().max(30), spec: turbineSpecSchema, curveCsv: z.string().max(100_000).optional(), isAssumed: z.boolean().default(true) });

export function turbinesRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  const out = (t: { id: string; name: string; archetype: string; paramsJson: string; isAssumed: boolean; createdAt: Date; createdById: string }) => ({ id: t.id, name: t.name, archetype: t.archetype, spec: JSON.parse(t.paramsJson) as unknown, isAssumed: t.isAssumed, createdAt: t.createdAt, createdById: t.createdById });
  r.get('/', need('turbine:read'), ah(async (_req, res) => res.json((await prisma.turbine.findMany({ orderBy: { createdAt: 'desc' } })).map(out))));
  r.post('/', need('turbine:write'), validate(turbineBody), ah(async (req, res) => {
    const b = req.body as z.infer<typeof turbineBody>;
    const t = await prisma.turbine.create({ data: { name: b.name, archetype: b.archetype, paramsJson: JSON.stringify(b.spec), curveCsvRef: b.curveCsv ?? null, isAssumed: !b.curveCsv && b.isAssumed, createdById: req.user!.id } });
    await audit(req, req.user!.id, 'turbine.create', 'turbine', t.id, { name: b.name });
    res.status(201).json(out(t));
  }));
  r.patch('/:id', need('turbine:write'), validate(idParam, 'params'), validate(turbineBody.partial()), ah(async (req, res) => {
    const b = req.body as Partial<z.infer<typeof turbineBody>>;
    const t = await prisma.turbine.update({ where: { id: req.params.id }, data: { name: b.name, archetype: b.archetype, paramsJson: b.spec ? JSON.stringify(b.spec) : undefined, curveCsvRef: b.curveCsv, isAssumed: b.isAssumed } }).catch(() => null);
    if (!t) return void res.status(404).json({ error: 'Not found' });
    await audit(req, req.user!.id, 'turbine.update', 'turbine', t.id, { name: t.name });
    res.json(out(t));
  }));
  r.delete('/:id', need('turbine:write'), validate(idParam, 'params'), ah(async (req, res) => {
    const t = await prisma.turbine.delete({ where: { id: req.params.id } }).catch(() => null);
    if (!t) return void res.status(404).json({ error: 'Not found' });
    await audit(req, req.user!.id, 'turbine.delete', 'turbine', t.id, { name: t.name });
    res.json({ ok: true });
  }));
  return r;
}

export function compareRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  r.post('/', need('compare:run'), validate(z.object({ params: paramsSchema, turbines: z.array(turbineSpecSchema).min(1).max(7) })), ah(async (req, res) => {
    const b = req.body as { params: SimParams; turbines: TurbineSpec[] };
    const items = runTurbineComparison(b.params, b.turbines);
    await audit(req, req.user!.id, 'turbine.compare', 'compare', '', { count: items.length, seed: b.params.scenario.seed });
    res.json(items.map((i) => ({ name: i.turbine.name, summary: i.result.summary, energySweep: energySweep(i.turbine, b.params), rotorDiameterM: i.turbine.rotorDiameterM, disclaimer: i.result.disclaimer, simulated: true })));
  }));
  return r;
}

const clientEvents = ['export.csv', 'export.pdf', 'export.print', 'fault.inject', 'scenario.run_local', 'parameters.edit_local'] as const;
export function auditRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  r.get('/', need('audit:read'), validate(z.object({ limit: z.coerce.number().int().min(1).max(500).default(200), before: z.string().optional() }), 'query'), ah(async (req, res) => {
    const q = req.query as unknown as { limit: number; before?: string };
    const rows = await prisma.auditLog.findMany({ where: q.before ? { createdAt: { lt: new Date(q.before) } } : undefined, orderBy: { createdAt: 'desc' }, take: q.limit, include: { user: { select: { email: true, name: true } } } });
    res.json(rows.map((x) => ({ id: x.id, at: x.createdAt, who: x.user?.email ?? null, action: x.action, entity: x.entity, entityId: x.entityId, meta: JSON.parse(x.metaJson) as unknown, ip: x.ip })));
  }));
  // Browser-side actions (local simulation runs, client exports, fault injections) are recorded here.
  r.post('/event', need('export'), validate(z.object({ action: z.enum(clientEvents), meta: z.record(z.union([z.string().max(200), z.number(), z.boolean()])).default({}) })), ah(async (req, res) => {
    const b = req.body as { action: string; meta: Record<string, unknown> };
    await audit(req, req.user!.id, b.action, 'client', '', b.meta);
    res.status(202).json({ ok: true });
  }));
  return r;
}

const telemetrySchema = z.object({ timestamp: z.string().max(40), v_bat: z.number(), i_pv: z.number(), i_wind: z.number(), i_bat: z.number(), i_load: z.number(), g_ref_wm2: z.number().optional(), wind_ms: z.number().optional(), t_bat: z.number().optional(), soc_est: z.number().optional() });
const ring: unknown[] = [];

/** Disabled by default (INGEST_ENABLED=false). Uses a bearer token, not a user session. */
export function ingestRouter(env: Env): Router {
  const r = Router();
  r.post('/telemetry', validate(telemetrySchema), (req, res) => {
    if (!env.INGEST_ENABLED) return void res.status(404).json({ error: 'Not found' });
    const token = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!safeEqual(token, env.INGEST_TOKEN)) return void res.status(401).json({ error: 'Unauthorised' });
    ring.push({ ...(req.body as object), receivedAt: new Date().toISOString(), measured: true });
    if (ring.length > 1000) ring.shift();
    res.status(202).json({ ok: true });
  });
  return r;
}
