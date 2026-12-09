// First-time setup: creates apps/api/.env with a freshly generated SESSION_SECRET (never overwrites an existing file).
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const target = 'apps/api/.env';
if (existsSync(target)) {
  console.log('apps/api/.env already exists: leaving it unchanged.');
} else {
  copyFileSync('.env.example', target);
  const secret = randomBytes(48).toString('hex');
  const text = readFileSync(target, 'utf8').replace('change-me-generate-a-long-random-string', secret).replace('DEMO_MODE=false', 'DEMO_MODE=true');
  writeFileSync(target, text);
  console.log('Created apps/api/.env with a random SESSION_SECRET and DEMO_MODE=true (local development only).');
}
