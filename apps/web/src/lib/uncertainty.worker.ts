/// <reference lib="webworker" />
/** Runs a tornado sweep off the UI thread. Engines: fast (v1), detailed (circuit-level, 1 simulated day per run), protection (analytic). */
import { detailed, type DesignParams, type ScenarioSettings } from '@hybrid/sim-core';

export interface TornadoRequest { engine: 'fast' | 'detailed' | 'protection'; design: DesignParams; scenario: ScenarioSettings; days?: number }
export type TornadoMessage =
  | { type: 'progress'; k: number; n: number }
  | { type: 'done'; base: Record<string, number>; rows: detailed.TornadoRow[]; ms: number }
  | { type: 'error'; message: string };

self.onmessage = (e: MessageEvent<TornadoRequest>) => {
  const { engine, design, scenario, days } = e.data;
  const t0 = performance.now();
  try {
    const base = { design, scenario: engine === 'detailed' ? { ...scenario, days: days ?? 1 } : scenario };
    const onProgress = (k: number, n: number) => (self as unknown as Worker).postMessage({ type: 'progress', k, n } satisfies TornadoMessage);
    const out = engine === 'fast' ? detailed.tornado(base, { onProgress })
      : engine === 'detailed' ? detailed.tornado(base, { params: detailed.DETAILED_UNCERTAIN_PARAMS, evaluate: detailed.detailedEvaluate({ days: days ?? 1 }), onProgress })
      : detailed.tornado(base, { params: detailed.PROTECTION_UNCERTAIN_PARAMS, evaluate: detailed.protectionEvaluate, sortBy: 'worstClear_ms', onProgress });
    (self as unknown as Worker).postMessage({ type: 'done', base: out.base, rows: out.rows, ms: performance.now() - t0 } satisfies TornadoMessage);
  } catch (err) {
    (self as unknown as Worker).postMessage({ type: 'error', message: (err as Error).message } satisfies TornadoMessage);
  }
};
