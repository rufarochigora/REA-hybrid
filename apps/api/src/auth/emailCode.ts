import { randomInt } from 'node:crypto';
import { prisma } from '../db';
import { defer } from '../defer';
import type { Env } from '../env';
import type { Mailer } from '../mail';
import { hashCode, safeEqual } from '../session';
import type { AuthProvider } from './provider';

const TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
// Per-address cap kept in the database (in-memory limiters are per serverless instance, so they cannot be the only control).
const MAX_CODES_PER_WINDOW = 5;
const WINDOW_MS = 15 * 60_000;

export class EmailCodeProvider implements AuthProvider {
  readonly name = 'email-code';
  constructor(private env: Env, private mailer: Mailer) {}

  async begin(email: string, _ip?: string): Promise<void> {
    const user = await prisma.user.findUnique({ where: { email } });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = hashCode(this.env.SESSION_SECRET, email, code); // same work for known and unknown emails
    if (!user || !user.active) return;
    const recent = await prisma.loginCode.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - WINDOW_MS) } } });
    if (recent >= MAX_CODES_PER_WINDOW) return; // same neutral response; no code is issued or sent
    await prisma.loginCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await prisma.loginCode.create({ data: { userId: user.id, codeHash, expiresAt: new Date(Date.now() + TTL_MS) } });
    // Not awaited: response time must not reveal whether the address is allow-listed. defer() keeps it alive on serverless.
    defer(
      this.mailer
        .send(email, 'Your REA Hybrid Simulator sign-in code', `Your one-time code is ${code}\nIt expires in 10 minutes and can be used once.\nIf you did not request it, ignore this message.`)
        .catch((e: Error) => console.error('mail send failed:', e.message)),
    );
  }

  async complete(email: string, proof: string): Promise<string | null> {
    const user = await prisma.user.findUnique({ where: { email } });
    const supplied = hashCode(this.env.SESSION_SECRET, email, proof.trim());
    if (!user || !user.active) { safeEqual(supplied, supplied); return null; }
    const row = await prisma.loginCode.findFirst({ where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!row || row.attempts >= MAX_ATTEMPTS) return null;
    if (!safeEqual(row.codeHash, supplied)) {
      await prisma.loginCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      return null;
    }
    await prisma.loginCode.update({ where: { id: row.id }, data: { usedAt: new Date() } });
    return user.id;
  }
}
