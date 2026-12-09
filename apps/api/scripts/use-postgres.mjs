// Switch the Prisma datasource provider between sqlite (default) and postgresql.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const target = process.argv[2] === 'sqlite' ? 'sqlite' : 'postgresql';
const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'schema.prisma');
const src = readFileSync(file, 'utf8');
const out = src.replace(/provider\s*=\s*"(sqlite|postgresql)"/, `provider = "${target}"`);
writeFileSync(file, out);
console.log(`Prisma provider set to ${target}.`);
console.log(target === 'postgresql'
  ? 'Now set DATABASE_URL to a postgres URL in apps/api/.env, then run: npm run db:setup'
  : 'Now set DATABASE_URL="file:./dev.db" in apps/api/.env, then run: npm run db:setup');
