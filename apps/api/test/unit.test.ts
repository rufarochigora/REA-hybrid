import { describe, expect, it } from 'vitest';
import { can } from '../src/can';
import { loadEnv } from '../src/env';
import { createSession, csrfFor, hashCode, verifySession, sign } from '../src/session';

const base = { SESSION_SECRET: 'x'.repeat(40) } as NodeJS.ProcessEnv;

describe('can()', () => {
  it('gives every active user full access and nobody else', () => {
    expect(can({ id: '1', active: true, roleLabel: 'intern' }, 'user:write')).toBe(true);
    expect(can({ id: '1', active: true, roleLabel: 'director' }, 'audit:read')).toBe(true);
    expect(can({ id: '1', active: false, roleLabel: 'engineer' }, 'scenario:read')).toBe(false);
    expect(can(undefined, 'scenario:read')).toBe(false);
  });
});

describe('session cookies', () => {
  const secret = 'a-long-test-secret-0123456789abcdef';
  it('round-trips and rejects tampering and expiry', () => {
    const { token, payload } = createSession(secret, 'u1', 1);
    expect(verifySession(secret, token)?.uid).toBe('u1');
    expect(verifySession('other-secret-other-secret-other', token)).toBeNull();
    expect(verifySession(secret, token.slice(0, -2) + 'xx')).toBeNull();
    expect(verifySession(secret, token, payload.exp + 1)).toBeNull();
    expect(verifySession(secret, undefined)).toBeNull();
    const forged = sign('wrong-secret-wrong-secret-wrong-s', { ...payload, uid: 'admin' });
    expect(verifySession(secret, forged)).toBeNull();
  });
  it('csrf token is bound to the session', () => {
    const a = createSession(secret, 'u1', 1).payload;
    const b = createSession(secret, 'u1', 1).payload;
    expect(csrfFor(secret, a)).not.toBe(csrfFor(secret, b));
    expect(csrfFor(secret, a)).toBe(csrfFor(secret, a));
  });
  it('code hashes depend on email and secret', () => {
    expect(hashCode(secret, 'a@x.com', '123456')).not.toBe(hashCode(secret, 'b@x.com', '123456'));
    expect(hashCode(secret, 'A@x.com', '123456')).toBe(hashCode(secret, 'a@x.com', '123456'));
  });
});

describe('environment safety', () => {
  it('refuses to start in production with DEMO_MODE on', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', DEMO_MODE: 'true', SMTP_HOST: 'smtp.x.com' })).toThrow(/DEMO_MODE/);
  });
  it('requires SMTP in production and a long secret', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/SMTP_HOST/);
    expect(() => loadEnv({ SESSION_SECRET: 'short-but-16-chars', NODE_ENV: 'production', SMTP_HOST: 'h' } as NodeJS.ProcessEnv)).toThrow(/32/);
  });
  it('allows demo mode in development and keeps it off by default', () => {
    expect(loadEnv({ ...base, DEMO_MODE: 'true' }).DEMO_MODE).toBe(true);
    expect(loadEnv(base).DEMO_MODE).toBe(false);
    expect(loadEnv(base).INGEST_ENABLED).toBe(false);
  });
  it('refuses self-signed SMTP certificates in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', SMTP_HOST: 'h', SMTP_ALLOW_SELF_SIGNED: 'true' })).toThrow(/SELF_SIGNED/);
  });
  it('requires an ingest token when ingestion is enabled', () => {
    expect(() => loadEnv({ ...base, INGEST_ENABLED: 'true' })).toThrow(/INGEST_TOKEN/);
  });
});
