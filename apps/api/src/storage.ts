import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { Env } from './env';

/**
 * Storage for generated CSV simulation series.
 *  - local (dev / self-hosted): files in DATA_DIR/series, ref = absolute path (unchanged legacy format)
 *  - Vercel Blob (when BLOB_READ_WRITE_TOKEN is set): private blob "series/<runId>.csv", ref = "blob:series/<runId>.csv"
 * Refs are stored in RunResult.seriesBlobRef, so old rows keep working.
 */
export class StorageError extends Error {}

const BLOB_PREFIX = 'blob:';
export const useBlob = (env: Env) => !!env.BLOB_READ_WRITE_TOKEN;

export async function saveSeries(env: Env, runId: string, csv: string): Promise<string> {
  if (useBlob(env)) {
    try {
      const { put } = await import('@vercel/blob');
      const pathname = `series/${runId}.csv`;
      await put(pathname, csv, { access: 'private', contentType: 'text/csv; charset=utf-8', addRandomSuffix: false, allowOverwrite: false, token: env.BLOB_READ_WRITE_TOKEN });
      return BLOB_PREFIX + pathname;
    } catch (e) {
      throw new StorageError(`Blob write failed: ${(e as Error).name}`);
    }
  }
  try {
    const dir = resolve(env.DATA_DIR, 'series');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${runId}.csv`);
    writeFileSync(file, csv, { flag: 'wx' }); // never overwrite an existing file
    return file;
  } catch (e) {
    throw new StorageError(`File write failed: ${(e as Error).message}`);
  }
}

/** Returns a readable stream, or null when the file does not exist. Throws StorageError on storage failures. */
export async function readSeries(env: Env, ref: string): Promise<Readable | null> {
  if (ref.startsWith(BLOB_PREFIX)) {
    if (!useBlob(env)) throw new StorageError('Blob storage is not configured');
    try {
      const { get } = await import('@vercel/blob');
      const r = await get(ref.slice(BLOB_PREFIX.length), { access: 'private', token: env.BLOB_READ_WRITE_TOKEN });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return Readable.fromWeb(r.stream as import('node:stream/web').ReadableStream);
    } catch (e) {
      if ((e as Error).name === 'BlobNotFoundError') return null;
      throw new StorageError(`Blob read failed: ${(e as Error).name}`);
    }
  }
  if (ref === 'pending') return null;
  // Local ref: only ever read inside DATA_DIR/series (by file name), so a stored path can never escape it.
  const file = join(resolve(env.DATA_DIR, 'series'), basename(ref));
  return existsSync(file) ? createReadStream(file) : null;
}
