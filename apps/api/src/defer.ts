import { waitUntil } from '@vercel/functions';

/**
 * Run background work (e.g. sending an email) without delaying the HTTP response.
 * On Vercel a serverless function can be frozen right after the response, which would silently drop un-awaited work,
 * so waitUntil keeps it alive. Elsewhere it is plain fire-and-forget.
 */
export function defer(task: Promise<unknown>): void {
  if (process.env.VERCEL) {
    try { waitUntil(task); return; } catch { /* fall through */ }
  }
  void task;
}
