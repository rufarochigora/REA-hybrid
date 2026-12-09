import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPrisma } from '../src/db';
import { defaultDesign } from '@hybrid/sim-core';

// `--turso` seeds the Turso database; otherwise the local SQLite file. Existing users are updated by e-mail, never duplicated;
// design parameters are only created when none exist (versions are never overwritten).
const { prisma, config } = createPrisma(process.argv.includes('--turso') ? 'turso' : undefined);

async function main() {
  console.log(`Seeding ${config.kind === 'turso' ? 'Turso ' + config.host : config.file}`);
  const list = JSON.parse(readFileSync(join(__dirname, 'allowlist.json'), 'utf8')) as { email: string; name: string; roleLabel: string }[];
  for (const u of list) {
    const email = u.email.trim().toLowerCase();
    await prisma.user.upsert({ where: { email }, update: { name: u.name, roleLabel: u.roleLabel }, create: { email, name: u.name, roleLabel: u.roleLabel, active: true } });
  }
  const any = await prisma.designParams.findFirst();
  if (!any) {
    const first = await prisma.user.findFirstOrThrow();
    await prisma.designParams.create({ data: { version: 1, paramsJson: JSON.stringify(defaultDesign()), note: 'Proposal defaults', editedById: first.id } });
  }
  console.log(`Seeded ${list.length} allow-listed users and default design parameters.`);
}
main().finally(() => prisma.$disconnect());
