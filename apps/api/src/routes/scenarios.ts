import { Router } from 'express';
import { z } from 'zod';
import { runSimulation, seriesToCsv, type SimParams } from '@hybrid/sim-core';
import { audit } from '../audit';
import { can } from '../can';
import { prisma } from '../db';
import type { Env } from '../env';
import { ah, idParam, need, requireAuth, validate } from '../middleware';
import { paramsSchema } from '../schemas';
import { buildReportPdf } from '../pdf';
import { readSeries, saveSeries, StorageError } from '../storage';

const createBody = z.object({ name: z.string().trim().min(1).max(120), description: z.string().max(1000).default(''), params: paramsSchema });
const patchBody = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().max(1000).optional(), params: paramsSchema.optional(), isReference: z.boolean().optional() });

type Row = { id: string; ownerId: string; name: string; description: string; paramsJson: string; seed: number; isReference: boolean; lockedById: string | null; createdAt: Date; owner?: { email: string } };
const out = (s: Row) => ({ id: s.id, name: s.name, description: s.description, params: JSON.parse(s.paramsJson) as unknown, seed: s.seed, isReference: s.isReference, lockedById: s.lockedById, ownerId: s.ownerId, owner: s.owner?.email, createdAt: s.createdAt });

export function scenariosRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));

  r.get('/', need('scenario:read'), ah(async (_req, res) => res.json((await prisma.scenario.findMany({ orderBy: { createdAt: 'desc' }, include: { owner: { select: { email: true } } } })).map(out))));

  r.post('/', need('scenario:write'), validate(createBody), ah(async (req, res) => {
    const b = req.body as { name: string; description: string; params: SimParams };
    const s = await prisma.scenario.create({ data: { ownerId: req.user!.id, name: b.name, description: b.description, paramsJson: JSON.stringify(b.params), seed: b.params.scenario.seed } });
    await audit(req, req.user!.id, 'scenario.save', 'scenario', s.id, { name: s.name, seed: s.seed, faults: b.params.scenario.faults.length });
    res.status(201).json(out(s));
  }));

  r.patch('/:id', need('scenario:write'), validate(idParam, 'params'), validate(patchBody), ah(async (req, res) => {
    const b = req.body as { name?: string; description?: string; params?: SimParams; isReference?: boolean };
    const cur = await prisma.scenario.findUnique({ where: { id: req.params.id } });
    if (!cur) return void res.status(404).json({ error: 'Not found' });
    const editing = b.name !== undefined || b.description !== undefined || b.params !== undefined;
    if (cur.isReference && editing) return void res.status(409).json({ error: 'Reference scenarios are locked. Unlock it first.' });
    const data: Record<string, unknown> = { name: b.name, description: b.description };
    if (b.params) { data.paramsJson = JSON.stringify(b.params); data.seed = b.params.scenario.seed; }
    if (b.isReference !== undefined) { if (!can(req.user, 'scenario:lock')) return void res.status(403).json({ error: 'Not permitted' }); data.isReference = b.isReference; data.lockedById = b.isReference ? req.user!.id : null; }
    const s = await prisma.scenario.update({ where: { id: cur.id }, data });
    await audit(req, req.user!.id, b.isReference !== undefined ? (b.isReference ? 'scenario.lock_reference' : 'scenario.unlock') : 'scenario.update', 'scenario', s.id, { name: s.name });
    res.json(out(s));
  }));

  r.post('/:id/duplicate', need('scenario:write'), validate(idParam, 'params'), ah(async (req, res) => {
    const cur = await prisma.scenario.findUnique({ where: { id: req.params.id } });
    if (!cur) return void res.status(404).json({ error: 'Not found' });
    const s = await prisma.scenario.create({ data: { ownerId: req.user!.id, name: `${cur.name} (copy)`, description: cur.description, paramsJson: cur.paramsJson, seed: cur.seed } });
    await audit(req, req.user!.id, 'scenario.duplicate', 'scenario', s.id, { from: cur.id });
    res.status(201).json(out(s));
  }));

  r.delete('/:id', need('scenario:write'), validate(idParam, 'params'), ah(async (req, res) => {
    const cur = await prisma.scenario.findUnique({ where: { id: req.params.id } });
    if (!cur) return void res.status(404).json({ error: 'Not found' });
    if (cur.isReference) return void res.status(409).json({ error: 'Reference scenarios are locked. Unlock it first.' });
    await prisma.scenario.delete({ where: { id: cur.id } });
    await audit(req, req.user!.id, 'scenario.delete', 'scenario', cur.id, { name: cur.name });
    res.json({ ok: true });
  }));

  r.post('/:id/run', need('scenario:run'), validate(idParam, 'params'), ah(async (req, res) => {
    const cur = await prisma.scenario.findUnique({ where: { id: req.params.id } });
    if (!cur) return void res.status(404).json({ error: 'Not found' });
    const params = JSON.parse(cur.paramsJson) as SimParams;
    const result = runSimulation(params);
    const run = await prisma.runResult.create({ data: { scenarioId: cur.id, paramsJson: cur.paramsJson, summaryJson: JSON.stringify(result.summary), seriesBlobRef: 'pending' } });
    let ref: string;
    try {
      ref = await saveSeries(env, run.id, seriesToCsv(result.series, { seed: result.seed, name: cur.name }));
    } catch (e) {
      await prisma.runResult.delete({ where: { id: run.id } }).catch(() => undefined); // no half-saved run
      console.error('series storage failed:', (e as Error).message);
      return void res.status(503).json({ error: 'Could not store the simulation series. Please try again later.' });
    }
    await prisma.runResult.update({ where: { id: run.id }, data: { seriesBlobRef: ref } });
    await audit(req, req.user!.id, 'scenario.run', 'run', run.id, { scenarioId: cur.id, seed: cur.seed });
    res.status(201).json({ runId: run.id, summary: result.summary, disclaimer: result.disclaimer, simulated: true });
  }));
  return r;
}

export function runsRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  r.get('/:id/series.csv', need('export'), validate(idParam, 'params'), ah(async (req, res) => {
    const run = await prisma.runResult.findUnique({ where: { id: req.params.id } });
    if (!run) return void res.status(404).json({ error: 'Not found' });
    let stream;
    try { stream = await readSeries(env, run.seriesBlobRef); } catch (e) {
      if (e instanceof StorageError) { console.error('series read failed:', e.message); return void res.status(503).json({ error: 'File storage is temporarily unavailable.' }); }
      throw e;
    }
    if (!stream) return void res.status(404).json({ error: 'Not found' });
    await audit(req, req.user!.id, 'export.csv', 'run', run.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="run-${run.id}.csv"`);
    stream.on('error', () => res.destroy()).pipe(res);
  }));
  r.get('/:id', need('scenario:read'), validate(idParam, 'params'), ah(async (req, res) => {
    const run = await prisma.runResult.findUnique({ where: { id: req.params.id } });
    if (!run) return void res.status(404).json({ error: 'Not found' });
    res.json({ id: run.id, scenarioId: run.scenarioId, createdAt: run.createdAt, summary: JSON.parse(run.summaryJson) as unknown });
  }));
  return r;
}

export function reportsRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  r.get('/:file', need('report:read'), ah(async (req, res) => {
    const m = /^([A-Za-z0-9_-]{1,64})\.pdf$/.exec(req.params.file);
    if (!m) return void res.status(400).json({ error: 'Invalid request' });
    const run = await prisma.runResult.findUnique({ where: { id: m[1] }, include: { scenario: true } });
    if (!run) return void res.status(404).json({ error: 'Not found' });
    const params = JSON.parse(run.paramsJson) as SimParams;
    const result = runSimulation(params); // deterministic: same seed + params reproduce the stored run exactly
    await audit(req, req.user!.id, 'export.pdf', 'run', run.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="report-${run.id}.pdf"`);
    buildReportPdf(res, { title: run.scenario?.name ?? 'Scenario run', who: req.user!.email, when: new Date(), result });
  }));
  return r;
}
