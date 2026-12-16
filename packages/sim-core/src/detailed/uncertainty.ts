/**
 * Uncertainty: seeded Monte Carlo and one-at-a-time tornado over ASSUMED parameters.
 * Three evaluators (Phase 6b):
 *  - `fastEvaluate`       v1 engine, hundreds of runs, blind to circuit-level parameters (LPSP, final SoC);
 *  - `detailedEvaluate`   circuit-level engine: sees cables, fuses, cell resistance, converter set-points; costs seconds per simulated day, so use few runs and short horizons;
 *  - `protectionEvaluate` analytic protection-coordination (milliseconds): sees fuse ratings, fuse I2t calibration and wiring lengths/sections, which only matter during faults.
 * The weather seed is held fixed so only the parameters vary.
 */
import { cloneParams } from '../params';
import { runSimulation } from '../engine';
import { Rng } from '../prng';
import type { SimParams } from '../types';
import { ASSUMED_WIRING, coordinationReport, sharedFuseF9 } from './coordination';
import { runWithKpis } from './kpi';
import type { RunOptions } from './run';

/** `path` is a SimParams path, or `x.i2tScale` / `x.wiring.<segment>.len_m|mm2` for the protection evaluator. */
export interface Uncertain { path: string; label: string; pct: number; min?: number; max?: number }
/** Half-widths are ASSUMED uniform +/- ranges. */
export const UNCERTAIN_PARAMS: Uncertain[] = [
  { path: 'scenario.psh', label: 'Peak sun hours', pct: 15 },
  { path: 'scenario.windMean', label: 'Mean wind speed', pct: 25 },
  { path: 'scenario.weibullK', label: 'Weibull shape k', pct: 15 },
  { path: 'design.battery.capacityWh', label: 'Battery capacity', pct: 10 },
  { path: 'design.battery.etaC', label: 'Charge efficiency', pct: 2, max: 1 },
  { path: 'design.battery.etaD', label: 'Discharge efficiency', pct: 2, max: 1 },
  { path: 'design.battery.internalR', label: 'Battery resistance', pct: 40 },
  { path: 'design.pv.pStcW', label: 'PV module rating', pct: 5 },
  { path: 'design.loads.0.powerW', label: 'L1 LED power', pct: 10 },
  { path: 'design.loads.2.powerW', label: 'L3 USB power', pct: 10 },
  { path: 'design.loads.3.powerW', label: 'L4 fan power', pct: 10 },
  { path: 'design.loads.4.powerW', label: 'L5 pump power', pct: 10 },
  { path: 'design.loads.5.powerW', label: 'L6 test bank power', pct: 10 },
  { path: 'design.wind.cc2Eff', label: 'Wind controller efficiency', pct: 8, max: 1 },
];

export type Metrics = Record<string, number> & { lpsp: number; finalSoc: number };
/** Parameters that are not part of SimParams (wiring and the fuse I2t calibration). */
export interface Extras { wiring: Record<string, { len_m: number; mm2: number }>; i2tScale: number }
export const defaultExtras = (): Extras => ({ wiring: JSON.parse(JSON.stringify(ASSUMED_WIRING)) as typeof ASSUMED_WIRING, i2tScale: 1 });
export type Evaluate = (p: SimParams, x: Extras) => Metrics;
export const fastEvaluate: Evaluate = (p) => { const s = runSimulation(p).summary; return { lpsp: s.lpsp, finalSoc: s.finalSoc }; };

/** Circuit-level evaluator. Metrics: lpsp, finalSoc, minCell_V, maxPackT_C, pvWh, cableShuntLossWh, fuseBlown (count), nonconverged. */
export function detailedEvaluate(o: { days?: number; run?: RunOptions } = {}): Evaluate {
  return (p) => {
    const q = cloneParams(p); if (o.days) q.scenario.days = o.days;
    const { result, kpi } = runWithKpis(q, o.run);
    const s = result.summary;
    return {
      lpsp: kpi.lpsp, finalSoc: kpi.finalSoc, minCell_V: kpi.minCell_V, maxPackT_C: kpi.maxPackT_C, pvWh: s.energyWh.pvDelivered,
      cableShuntLossWh: s.energyWh.cableAndShunt, fuseBlown: result.events.filter((e) => e.kind === 'blown').length, nonconverged: s.nonconverged,
    };
  };
}

/** Analytic protection evaluator. Metrics: selectiveFraction (assumed wiring), worstClear_ms, clear_<node>_ms (time to clear a short at each node), f9LoadingPct, f9StallBlow_s. `lpsp` and `finalSoc` are 0 (not meaningful). */
export const protectionEvaluate: Evaluate = (p, x) => {
  const rows = coordinationReport({ design: p.design, wiring: x.wiring, i2tScale: x.i2tScale }).filter((r) => r.wiring === 'assumed');
  const f9 = sharedFuseF9(p.design);
  return {
    lpsp: 0, finalSoc: 0, selectiveFraction: rows.filter((r) => r.selective).length / rows.length,
    ...Object.fromEntries(rows.map((r) => [`clear_${r.node}_ms`, 1000 * (Number.isFinite(r.t_s) ? r.t_s : 1e3)])),
    worstClear_ms: 1000 * Math.max(...rows.map((r) => (Number.isFinite(r.t_s) ? r.t_s : 1e3))), f9LoadingPct: f9.loadingPct, f9StallBlow_s: Math.min(f9.stallBlow_s, 1e4),
  };
};

/** Circuit-level parameters (ASSUMED half-widths) for the detailed evaluator. */
export const DETAILED_UNCERTAIN_PARAMS: Uncertain[] = [
  { path: 'scenario.psh', label: 'Peak sun hours', pct: 15 },
  { path: 'scenario.windMean', label: 'Mean wind speed', pct: 25 },
  { path: 'design.battery.capacityWh', label: 'Battery capacity', pct: 10 },
  { path: 'design.battery.internalR', label: 'Battery resistance', pct: 40 },
  { path: 'design.cables.pvLenM', label: 'PV cable length', pct: 30 },
  { path: 'design.cables.turbineLenM', label: 'Turbine cable length', pct: 30 },
  { path: 'design.wind.dumpOhm', label: 'Dump resistor', pct: 5 },
  { path: 'design.cc1.absorbV', label: 'CC1 absorption voltage', pct: 1.5 },
  { path: 'design.loads.0.powerW', label: 'L1 LED power', pct: 10 },
  { path: 'design.loads.3.powerW', label: 'L4 fan power', pct: 10 },
  { path: 'design.loads.4.powerW', label: 'L5 pump power', pct: 10 },
  { path: 'design.loads.5.powerW', label: 'L6 test bank power', pct: 10 },
];
/** Fuse and wiring parameters for the protection evaluator (lengths and fuse I2t calibration are ASSUMED; ratings are exact, so they are varied by one standard step in the tornado, not sampled). */
export const PROTECTION_UNCERTAIN_PARAMS: Uncertain[] = [
  { path: 'x.i2tScale', label: 'Fuse I2t calibration', pct: 50 },
  { path: 'x.wiring.battery.len_m', label: 'Battery lead length', pct: 50 },
  { path: 'x.wiring.bus.len_m', label: 'Bus lead length', pct: 50 },
  { path: 'x.wiring.loadBus.len_m', label: 'Load-bus lead length', pct: 50 },
  { path: 'x.wiring.branch.len_m', label: 'Branch lead length', pct: 50 },
  { path: 'x.wiring.control.len_m', label: 'Control lead length', pct: 50 },
  { path: 'design.fuses.F9', label: 'F9 rating', pct: 40 },
  { path: 'design.fuses.F5', label: 'F5 rating', pct: 40 },
  { path: 'design.fuses.F7', label: 'F7 rating', pct: 40 },
  { path: 'design.fuses.F8', label: 'F8 rating', pct: 40 },
  { path: 'design.fuses.F4', label: 'F4 rating', pct: 40 },
  { path: 'design.battery.internalR', label: 'Battery resistance', pct: 40 },
];

function withFactor(base: SimParams, changes: [Uncertain, number][]): { p: SimParams; x: Extras } {
  const p = cloneParams(base), x = defaultExtras();
  for (const [u, f] of changes) {
    const keys = u.path.split('.');
    let o = (keys[0] === 'x' ? x : p) as unknown as Record<string, unknown>;
    for (const key of keys.slice(keys[0] === 'x' ? 1 : 0, -1)) o = o[key] as Record<string, unknown>;
    const last = keys[keys.length - 1];
    o[last] = Math.min(u.max ?? Infinity, Math.max(u.min ?? 0, (o[last] as number) * f));
  }
  return { p, x };
}

export interface Stats { mean: number; p5: number; p50: number; p95: number; min: number; max: number }
function stats(x: number[]): Stats {
  const s = [...x].sort((a, b) => a - b);
  const q = (f: number) => { const k = f * (s.length - 1), i = Math.floor(k); return s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]); };
  return { mean: s.reduce((a, b) => a + b, 0) / s.length, p5: q(0.05), p50: q(0.5), p95: q(0.95), min: s[0], max: s[s.length - 1] };
}

export interface MonteCarloResult { runs: number; lpsp: Stats; finalSoc: Stats; /** statistics of every metric the evaluator returned */ stats: Record<string, Stats>; samples: Metrics[] }
export function monteCarlo(base: SimParams, o: { runs?: number; seed?: number; params?: Uncertain[]; evaluate?: Evaluate; maxRuns?: number; onProgress?: (k: number, n: number) => void } = {}): MonteCarloResult {
  const n = Math.max(2, Math.min(o.maxRuns ?? 500, Math.round(o.runs ?? 100)));
  const rng = Rng.stream(o.seed ?? 1, 90), us = o.params ?? UNCERTAIN_PARAMS, ev = o.evaluate ?? fastEvaluate;
  const samples: Metrics[] = [];
  for (let k = 0; k < n; k++) {
    const { p, x } = withFactor(base, us.map((u) => [u, 1 + (u.pct / 100) * (2 * rng.next() - 1)] as [Uncertain, number]));
    samples.push(ev(p, x));
    o.onProgress?.(k + 1, n);
  }
  const st: Record<string, Stats> = {};
  for (const key of Object.keys(samples[0])) st[key] = stats(samples.map((s) => s[key]));
  return { runs: n, lpsp: st.lpsp, finalSoc: st.finalSoc, stats: st, samples };
}

export interface TornadoRow { label: string; path: string; low: Metrics; high: Metrics; swingLpsp: number; swingSoc: number; /** |high - low| of every metric */ swing: Record<string, number> }
/** One-at-a-time +/- swing of each parameter. Rows are sorted by `sortBy` (default: LPSP swing, then final-SoC swing). */
export function tornado(base: SimParams, o: { params?: Uncertain[]; evaluate?: Evaluate; sortBy?: string; onProgress?: (k: number, n: number) => void } = {}): { base: Metrics; rows: TornadoRow[] } {
  const ev = o.evaluate ?? fastEvaluate, us = o.params ?? UNCERTAIN_PARAMS;
  const run = (changes: [Uncertain, number][]) => { const { p, x } = withFactor(base, changes); return ev(p, x); };
  let k = 0;
  const rows = us.map((u) => {
    const low = run([[u, 1 - u.pct / 100]]); o.onProgress?.(++k, us.length * 2);
    const high = run([[u, 1 + u.pct / 100]]); o.onProgress?.(++k, us.length * 2);
    const swing: Record<string, number> = {}; for (const key of Object.keys(high)) swing[key] = Math.abs(high[key] - low[key]);
    return { label: u.label, path: u.path, low, high, swingLpsp: swing.lpsp, swingSoc: swing.finalSoc, swing };
  });
  const key = o.sortBy;
  return { base: run([]), rows: rows.sort((a, b) => (key ? b.swing[key] - a.swing[key] : b.swingLpsp - a.swingLpsp || b.swingSoc - a.swingSoc)) };
}
