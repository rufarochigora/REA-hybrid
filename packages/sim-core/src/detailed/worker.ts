/**
 * Phase 5: Web Worker entry for the detailed engine. The UI thread posts one `run` message and receives `progress` messages and a
 * final `result` whose typed arrays are transferred (not copied). The protocol is plain data so it can be exercised without a
 * browser: `handleWorkerMessage(msg, post)` is what `self.onmessage` calls.
 *
 * In the web app: `new Worker(new URL('@hybrid/sim-core/detailed/worker', import.meta.url), { type: 'module' })` (wired in Phase 7).
 */
import type { SimParams } from '../types';

/** The sim-core tsconfig has no DOM lib: the only transferables used are ArrayBuffers. */
type Transferable = ArrayBuffer;
import { DetailedRun, nowMs, type RunOptions, type RunResult } from './run';

export type WorkerRequest = { type: 'run'; id: number; params: SimParams; options?: RunOptions; progressEvery_s?: number } | { type: 'cancel'; id: number };
export type WorkerResponse =
  | { type: 'progress'; id: number; t_s: number; total_s: number; wall_ms: number }
  | { type: 'result'; id: number; result: RunResult }
  | { type: 'error'; id: number; message: string };

const cancelled = new Set<number>();

export function handleWorkerMessage(msg: WorkerRequest, post: (r: WorkerResponse, transfer?: Transferable[]) => void): void {
  if (msg.type === 'cancel') { cancelled.add(msg.id); return; }
  try {
    const run = new DetailedRun(msg.params, msg.options);
    const every = msg.progressEvery_s ?? 3600;
    const t0 = nowMs();
    let next = every;
    while (!run.done) {
      if (cancelled.delete(msg.id)) { post({ type: 'error', id: msg.id, message: 'cancelled' }); return; }
      run.runUntil(Math.min(next, run.total_s));
      post({ type: 'progress', id: msg.id, t_s: run.t_s, total_s: run.total_s, wall_ms: nowMs() - t0 });
      next += every;
    }
    const result = run.result();
    const transfer: Transferable[] = [result.t_s.buffer as ArrayBuffer];
    for (const a of Object.values(result.mean)) transfer.push(a.buffer as ArrayBuffer);
    for (const a of [...Object.values(result.min), ...Object.values(result.max)]) if (a) transfer.push(a.buffer as ArrayBuffer);
    post({ type: 'result', id: msg.id, result }, transfer);
  } catch (e) {
    post({ type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) });
  }
}

/** Worker global wiring; a no-op outside a worker. */
declare const self: { onmessage: ((e: { data: WorkerRequest }) => void) | null; postMessage: (m: WorkerResponse, t?: Transferable[]) => void } | undefined;
if (typeof self !== 'undefined' && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  self.onmessage = (e) => handleWorkerMessage(e.data, (r, t) => self!.postMessage(r, t));
}
