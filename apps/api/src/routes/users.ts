import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { prisma } from '../db';
import type { Env } from '../env';
import { ah, emailSchema, idParam, need, requireAuth, validate } from '../middleware';

const pub = { id: true, email: true, name: true, roleLabel: true, active: true, createdAt: true, lastLoginAt: true } as const;

export function usersRouter(env: Env): Router {
  const r = Router();
  r.use(requireAuth(env));
  r.get('/', need('user:read'), ah(async (_req, res) => res.json(await prisma.user.findMany({ select: pub, orderBy: { createdAt: 'asc' } }))));

  r.post('/', need('user:write'), validate(z.object({ email: emailSchema, name: z.string().trim().min(1).max(80), roleLabel: z.string().trim().min(1).max(80) })), ah(async (req, res) => {
    const b = req.body as { email: string; name: string; roleLabel: string };
    const u = await prisma.user.upsert({ where: { email: b.email }, update: { name: b.name, roleLabel: b.roleLabel, active: true }, create: { ...b, active: true }, select: pub });
    await audit(req, req.user!.id, 'user.add', 'user', u.id, { email: u.email, roleLabel: u.roleLabel });
    res.status(201).json(u);
  }));

  r.patch('/:id', need('user:write'), validate(idParam, 'params'), validate(z.object({ name: z.string().trim().min(1).max(80).optional(), roleLabel: z.string().trim().min(1).max(80).optional(), active: z.boolean().optional() })), ah(async (req, res) => {
    const id = req.params.id;
    const b = req.body as { name?: string; roleLabel?: string; active?: boolean };
    if (b.active === false) {
      const others = await prisma.user.count({ where: { active: true, NOT: { id } } });
      if (others === 0) return void res.status(409).json({ error: 'Cannot deactivate the last active user' });
    }
    const u = await prisma.user.update({ where: { id }, data: b, select: pub }).catch(() => null);
    if (!u) return void res.status(404).json({ error: 'Not found' });
    await audit(req, req.user!.id, b.active === false ? 'user.deactivate' : b.active === true ? 'user.activate' : 'user.update', 'user', id, b as Record<string, unknown>);
    res.json(u);
  }));

  r.delete('/:id', need('user:write'), validate(idParam, 'params'), ah(async (req, res) => {
    const id = req.params.id;
    const others = await prisma.user.count({ where: { active: true, NOT: { id } } });
    if (others === 0) return void res.status(409).json({ error: 'Cannot deactivate the last active user' });
    const u = await prisma.user.update({ where: { id }, data: { active: false }, select: pub }).catch(() => null);
    if (!u) return void res.status(404).json({ error: 'Not found' });
    await audit(req, req.user!.id, 'user.deactivate', 'user', id, { email: u.email });
    res.json(u); // soft delete: history is kept
  }));
  return r;
}
