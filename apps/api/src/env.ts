import 'dotenv/config';
import { z } from 'zod';
import { isProduction, resolveDbConfig } from './dbConfig';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  SESSION_SECRET: z.string().min(16, 'SESSION_SECRET must be at least 16 characters'),
  SESSION_HOURS: z.coerce.number().default(12),
  COOKIE_SECURE: bool,
  TRUST_PROXY: bool,
  // Local development only (SQLite file). Ignored in production, which always uses Turso.
  DATABASE_URL: z.string().default('file:./dev.db'),
  // Production database (Turso). Server-side only.
  TURSO_DATABASE_URL: z.string().default(''),
  TURSO_AUTH_TOKEN: z.string().default(''),
  // Persistent CSV storage (Vercel Blob). Set automatically when a Blob store is connected to the Vercel project.
  BLOB_READ_WRITE_TOKEN: z.string().default(''),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: bool,
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  // Development only: accept a self-signed certificate (antivirus / proxy that scans TLS). Refused in production.
  SMTP_ALLOW_SELF_SIGNED: bool,
  MAIL_FROM: z.string().default('REA Hybrid Simulator <no-reply@rea.co.zw>'),
  DEMO_MODE: bool,
  INGEST_ENABLED: bool,
  INGEST_TOKEN: z.string().default(''),
  SERVE_WEB: bool,
  DATA_DIR: z.string().default('./data'),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Behind Vercel's proxy the client IP comes from X-Forwarded-For, which rate limiting needs.
  // Vercel always runs production code paths, even if NODE_ENV was not set (it must NOT be set as a project variable: it would skip dev dependencies at build time).
  const src: NodeJS.ProcessEnv = source.VERCEL ? { ...source, NODE_ENV: 'production', ...(source.TRUST_PROXY === undefined ? { TRUST_PROXY: 'true' } : {}) } : source;
  const parsed = schema.safeParse(src);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    if (env.DEMO_MODE) throw new Error('Refusing to start: DEMO_MODE=true is not allowed in production.');
    if (env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters in production.');
    if (env.SMTP_ALLOW_SELF_SIGNED) throw new Error('Refusing to start: SMTP_ALLOW_SELF_SIGNED=true is not allowed in production.');
    if (!env.SMTP_HOST) throw new Error('SMTP_HOST must be configured in production (email one-time-code sign-in).');
  }
  if (isProduction(source)) {
    // Fails fast with a clear message; never falls back to a local SQLite file.
    resolveDbConfig(source);
    if (env.COOKIE_SECURE === false && env.NODE_ENV === 'production') console.warn('COOKIE_SECURE=false in production: session cookies will not be marked Secure.');
  }
  if (source.VERCEL && !env.BLOB_READ_WRITE_TOKEN) {
    throw new Error('BLOB_READ_WRITE_TOKEN is required on Vercel: the function filesystem is not persistent, so CSV series need Vercel Blob.');
  }
  if (env.INGEST_ENABLED && env.INGEST_TOKEN.length < 24) throw new Error('INGEST_TOKEN (24+ chars) is required when INGEST_ENABLED=true.');
  return env;
}