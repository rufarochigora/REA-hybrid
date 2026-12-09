import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { audit } from '../audit';
import { EmailCodeProvider } from '../auth/emailCode';
import { prisma } from '../db';
import type { Env } from '../env';
import { createMailer } from '../mail';
import { ah, cookieOptions, emailSchema, requireAuth, startSession, validate } from '../middleware';
import { COOKIE_NAME, csrfFor } from '../session';
import { createHash } from 'node:crypto';

const neutral = { message: 'If this address is authorised, a one-time code has been sent. It expires in 10 minutes.' };

export function authRouter(env: Env): Router {
  const r = Router();
  const provider = new EmailCodeProvider(env, createMailer(env));
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again later.' } });
  const perEmail = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `${(req.body as { email?: string })?.email ?? ''}`.toLowerCase().slice(0, 254) || 'none', validate: false, message: { error: 'Too many attempts. Try again later.' } });
  const hashEmail = (e: string) => createHash('sha256').update(e).digest('hex').slice(0, 12);

  const demoAllowed = (ip: string | undefined) => env.DEMO_MODE && env.NODE_ENV !== 'production' && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip ?? '');

  r.get('/config', (req, res) => res.json({ provider: provider.name, demoMode: demoAllowed(req.ip) }));

  r.post('/request-code', limiter, perEmail, validate(z.object({ email: emailSchema })), ah(async (req, res) => {
    const { email } = req.body as { email: string };
    const user = await prisma.user.findUnique({ where: { email } });
    await audit(req, user?.id ?? null, user ? 'auth.code_requested' : 'auth.code_requested_unlisted', 'user', user?.id ?? '', user ? {} : { emailHash: hashEmail(email) });
    await provider.begin(email, req.ip ?? '');
    res.json(neutral);
  }));

  r.post('/verify-code', limiter, perEmail, validate(z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) })), ah(async (req, res) => {
    const { email, code } = req.body as { email: string; code: string };
    const uid = await provider.complete(email, code);
    if (!uid) {
      await audit(req, null, 'auth.login_failed', 'user', '', { emailHash: hashEmail(email) });
      return void res.status(401).json({ error: 'That code is invalid or has expired.' });
    }
    await prisma.user.update({ where: { id: uid }, data: { lastLoginAt: new Date() } });
    startSession(env, res, uid);
    await audit(req, uid, 'auth.login', 'user', uid);
    res.json({ ok: true });
  }));

  r.post('/demo-login', limiter, validate(z.object({ email: emailSchema })), ah(async (req, res) => {
    if (!demoAllowed(req.ip)) return void res.status(404).json({ error: 'Not found' });
    const { email } = req.body as { email: string };
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.active) return void res.status(401).json({ error: 'Not authorised' });
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    startSession(env, res, user.id);
    await audit(req, user.id, 'auth.login_demo', 'user', user.id);
    res.json({ ok: true });
  }));

  r.post('/logout', requireAuth(env, { csrf: false }), ah(async (req, res) => {
    await audit(req, req.user!.id, 'auth.logout', 'user', req.user!.id);
    res.clearCookie(COOKIE_NAME, { ...cookieOptions(env), maxAge: undefined });
    res.json({ ok: true });
  }));
  return r;
}

export function meRouter(env: Env): Router {
  const r = Router();
  r.get('/', requireAuth(env), (req, res) => {
    const u = req.user!;
    res.json({ user: { id: u.id, email: u.email, name: u.name, roleLabel: u.roleLabel }, csrfToken: csrfFor(env.SESSION_SECRET, req.session!) });
  });
  return r;
}
