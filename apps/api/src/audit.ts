import type { Request } from 'express';
import { prisma } from './db';

export async function audit(req: Request | null, userId: string | null, action: string, entity = '', entityId = '', meta: Record<string, unknown> = {}) {
  try {
    await prisma.auditLog.create({ data: { userId, action, entity, entityId, metaJson: JSON.stringify(meta), ip: req?.ip ?? '' } });
  } catch (e) {
    console.error('audit write failed', (e as Error).message); // never log request bodies or secrets
  }
}
