import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface SessionPayload { uid: string; sid: string; iat: number; exp: number }
export const COOKIE_NAME = 'hs_session';

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createSession(secret: string, uid: string, hours: number, now = Date.now()): { token: string; payload: SessionPayload } {
  const payload: SessionPayload = { uid, sid: randomBytes(12).toString('hex'), iat: now, exp: now + hours * 3600_000 };
  return { token: sign(secret, payload), payload };
}
export function sign(secret: string, payload: SessionPayload): string {
  const body = b64(JSON.stringify(payload));
  return `${body}.${hmac(secret, body)}`;
}
export function verifySession(secret: string, token: string | undefined, now = Date.now()): SessionPayload | null {
  if (!token) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac || !safeEqual(mac, hmac(secret, body))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (typeof p.uid !== 'string' || typeof p.exp !== 'number' || p.exp <= now) return null;
    return p;
  } catch { return null; }
}
/** Synchroniser token tied to the session; sent back by the SPA in the x-csrf-token header. */
export function csrfFor(secret: string, p: SessionPayload): string {
  return hmac(secret, `csrf:${p.uid}:${p.sid}`);
}
export function hashCode(secret: string, email: string, code: string): string {
  return hmac(secret, `code:${email.toLowerCase()}:${code}`);
}
