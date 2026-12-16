/**
 * Phase 5 run driver: stimulus -> plant -> decimated output, with an event- and activity-driven adaptive step.
 *
 * Step selection (each rule has a physical reason; the rules are listed in the run summary as step-limiter counts):
 *  1. plant hint: protection timers, LVD threshold proximity, CC2 regulation stability, CC1 start-up and P&O sample period
 *     (see `stepHint` in plant.ts);
 *  2. stimulus activity: the window [t, t+dt] must not contain a change of plane-of-array irradiance above
 *     max(relG * G, absG) while CC1 is converting, nor a change of hub wind speed above dV while the rotor is turning;
 *  3. settle time after any event (circuit event, firmware mode change, tier change, schedule edge): fine steps for `settle_s`;
 *  4. boundaries: the next output interval edge, the next load-schedule edge, the end of the run;
 *  5. growth limit: the step may at most double from one step to the next, and drops at once when a rule asks for it.
 * The plant is driven with the WINDOW MEAN of the 1 s stimulus over the step. `fixedDt_s` switches the adaptivity off (reference).
 */
import { airDensity } from '../params';
import type { LoadDef, SimParams } from '../types';
import type { CircuitEvent } from './solver/types';
import { fromScenarioFault } from './faults';
import { buildLoadPlant } from './plant';
import { Stimulus, type StimWindow } from './stimulus';

export interface RunOptions {
  /** Smallest / largest electrical step, s (brief: 0.1 s - 60 s). */
  dtMin_s?: number; dtMax_s?: number;
  /** Decimation interval of the stored series, s (steps are aligned to it). */
  outputInterval_s?: number;
  /** Disable adaptivity and step at this fixed dt (reference run). */
  fixedDt_s?: number;
  relG?: number; absG_Wm2?: number; dV_ms?: number; settle_s?: number; pnoSettled_s?: number;
  /** Largest step while the turbine is turning (limits how much turbulence is averaged away). */
  windActiveMax_s?: number;
}

/** Wall clock in ms (works in Node, browsers and workers without the DOM lib). */
export const nowMs = (): number => (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now();

export const CHANNELS = [
  'vBus_V', 'iBat_A', 'soc_true', 'soc_est', 'pPvIn_W', 'pCc1Out_W', 'pWindRect_W', 'pDump_W', 'pLoad_W', 'tPack_C',
  'g_Wm2', 'v_ms', 'ta_C', 'cc1Mode', 'cc2Mode', 'rpm', 'vCellMin_V', 'tier', 'dt_s',
] as const;
export type Channel = (typeof CHANNELS)[number];
const MODE1 = { off: 0, startup: 1, bulk: 2, absorb: 3, float: 4 } as Record<string, number>;
const MODE2 = { charging: 0, regulating: 1, dumping: 2, braked: 3 } as Record<string, number>;

export interface RunSummary {
  simulated_s: number; wall_ms: number; steps: number; meanDt_s: number;
  /** Histogram of accepted step lengths: key = dt in s. */
  dtHistogram: Record<string, number>;
  /** How often each rule was the binding one. */
  limiter: Record<string, number>;
  worstStep: { t_s: number; residual_A: number; flags: string[]; dt_s: number; limiter: string };
  maxResidual_A: number; maxIterations: number; nonconverged: number; gminSteps: number; eventStorms: number;
  closureRelError: number;
  energyWh: { pvDelivered: number; windDelivered: number; loadsConsumed: number; batteryNet: number; cc1Loss: number; dump: number; cableAndShunt: number };
  harvestedCc1_Wh: number;
  /** Energy drawn by the CC1 numerical stabiliser (not a physical load; bounded by CC1_STAB). It is inside the circuit's ledger loss but excluded from `energyWh.cc1Loss`. */
  cc1StabiliserWh: number;
  stimulus: { source: { irradiance: string; wind: string }; pshTarget_h: number; pshActual_h: number; meanWind_ms: number };
  events: number;
}

export interface RunResult {
  interval_s: number;
  /** Mid-time of each stored interval, s. */
  t_s: Float64Array;
  mean: Record<Channel, Float32Array>;
  min: Partial<Record<Channel, Float32Array>>;
  max: Partial<Record<Channel, Float32Array>>;
  events: CircuitEvent[];
  summary: RunSummary;
}

const MINMAX: Channel[] = ['vBus_V', 'iBat_A', 'vCellMin_V', 'g_Wm2', 'v_ms', 'tPack_C', 'pLoad_W'];

/** Hours-of-day edges of every load window, in seconds of the day (for aligning steps with schedule changes). */
function scheduleEdges(loads: LoadDef[]): number[] {
  const e = new Set<number>([0]);
  for (const l of loads) for (const [a, b] of l.hours) { e.add(Math.round(a * 3600)); e.add(Math.round(b * 3600) % 86400); }
  return [...e].sort((x, y) => x - y);
}

export class DetailedRun {
  readonly plant: ReturnType<typeof buildLoadPlant>;
  readonly stim: Stimulus;
  readonly opts: Required<Omit<RunOptions, 'fixedDt_s'>> & { fixedDt_s?: number };
  readonly total_s: number;
  private nOut: number;
  private win: StimWindow = { g: 0, gClear: 0, ta: 0, v: 0, rho: 1, regime: 0, gMin: 0, gMax: 0, vMin: 0, vMax: 0 };
  private edges: number[];
  private faults: { from_s: number; to_s: number; apply: () => () => void; clear: (() => void) | null }[] = [];
  private acc: { sum: Float64Array; min: Float64Array; max: Float64Array };
  private vals = new Float64Array(CHANNELS.length);
  private outIdx = 0; private accT = 0;
  private mean: Record<string, Float32Array> = {}; private minS: Record<string, Float32Array> = {}; private maxS: Record<string, Float32Array> = {};
  private tOut: Float64Array;
  private dtPrev = 1; private lastEventT = -Infinity; private evCount = 0;
  private hist = new Map<number, number>(); private limiter: Record<string, number> = {};
  private worst = { t_s: 0, residual_A: 0, flags: [] as string[], dt_s: 0, limiter: '' }; private lastWhy = ''; private steps = 0; private maxRes = 0; private maxIt = 0; private nonconv = 0; private gmin = 0; private storms = 0;
  private eStab_J = 0;
  private wallMs = 0; private sumV = 0; private lastTier = 0;
  private ch = new Map<string, number>();
  lastSol: import("./solver/types").Solution | null = null;
  private anemShear: number;

  constructor(readonly params: SimParams, o: RunOptions = {}) {
    const sc = params.scenario, d = params.design;
    this.total_s = Math.round(sc.days * 86400);
    this.opts = {
      dtMin_s: 1, dtMax_s: 60, outputInterval_s: 60, relG: 0.05, absG_Wm2: 10, dV_ms: 1.0, settle_s: 10, pnoSettled_s: 2, windActiveMax_s: 5, ...o,
    } as DetailedRun['opts'];
    this.stim = new Stimulus(params);
    this.anemShear = this.stim.anemometerShear;
    this.plant = buildLoadPlant(d, {
      soc0: sc.initialSoc, capacity_Ah: d.battery.capacityWh / d.battery.nominalV, managed: sc.managementEnabled,
      pv: sc.pvEnabled, wind: sc.windEnabled, seed: sc.seed, anemShear: this.anemShear,
    });
    const ctl = sc.controls;
    this.plant.s3.set(ctl.s3); this.plant.s4.set(ctl.s4);
    if (this.plant.pv) this.plant.c.get<import('./components').Switch>('S1').set(ctl.s1);
    if (this.plant.wt) { this.plant.wt.gen.setS2(ctl.s2); this.plant.wt.gen.setSwB(ctl.swB); }
    this.plant.c.eventLog.length = 0;
    this.edges = scheduleEdges(d.loads);
    for (const f of sc.faults) {
      const a = fromScenarioFault(f, this.plant, d.wind.brakeTripSpeed);
      if (a) this.faults.push({ from_s: f.startHour * 3600, to_s: f.endHour * 3600, apply: a.apply, clear: null });
    }
    this.nOut = Math.ceil(this.total_s / this.opts.outputInterval_s);
    this.tOut = new Float64Array(this.nOut);
    CHANNELS.forEach((n, i) => { this.ch.set(n, i); this.mean[n] = new Float32Array(this.nOut); });
    for (const n of MINMAX) { this.minS[n] = new Float32Array(this.nOut); this.maxS[n] = new Float32Array(this.nOut); }
    this.acc = { sum: new Float64Array(CHANNELS.length), min: new Float64Array(CHANNELS.length).fill(Infinity), max: new Float64Array(CHANNELS.length).fill(-Infinity) };
    this.updateSchedule(0);
  }

  get t_s(): number { return this.plant.c.t_s; }
  get done(): boolean { return this.t_s >= this.total_s - 1e-9; }

  /** Loads the schedule (and the operator overrides) switch on at time t. */
  private updateSchedule(t: number): void {
    const sc = this.params.scenario;
    const hod = (t % 86400) / 3600;
    for (const l of this.params.design.loads) {
      if (!['L1', 'L3', 'L4', 'L5', 'L6'].includes(l.id)) continue;
      const o = sc.controls.loadOverride[l.id];
      const inProfile = sc.profile === 'custom' ? true : l.profiles.includes(sc.profile);
      const on = o === 'on' ? true : o === 'off' ? false : inProfile && l.hours.some(([a, b]) => hod >= a && hod < b);
      const id = l.id as 'L1' | 'L3' | 'L4' | 'L5' | 'L6';
      if (on) this.plant.want.add(id); else this.plant.want.delete(id);
    }
  }
  /** Apply and remove scenario faults at their edges (the step is aligned to them). */
  private updateFaults(t: number): void {
    for (const f of this.faults) {
      const on = t >= f.from_s - 1e-9 && t < f.to_s - 1e-9;
      if (on === !!f.clear) continue;
      if (on) f.clear = f.apply(); else { f.clear!(); f.clear = null; }
      this.lastEventT = t;
    }
  }
  private nextEdge(t: number): number {
    const day = Math.floor(t / 86400), tod = t - day * 86400;
    for (const e of this.edges) if (e > tod + 1e-9) return day * 86400 + e;
    return (day + 1) * 86400 + this.edges[0];
  }

  /** Choose the next step length; records which rule bound it. */
  private chooseDt(t: number): number {
    const o = this.opts, p = this.plant;
    if (o.fixedDt_s) { this.limiter.fixed = (this.limiter.fixed ?? 0) + 1; return Math.min(o.fixedDt_s, this.total_s - t, this.nextOutputEdge(t) - t); }
    let dt = Math.min(o.dtMax_s, Math.max(o.dtMin_s, this.dtPrev * 2));
    let why = dt === o.dtMax_s ? 'dtMax' : 'growth';
    const bound = (x: number, r: string) => { if (x < dt - 1e-9) { dt = Math.max(x, 1e-3); why = r; } };
    const hint = p.stepHint(o.pnoSettled_s);
    bound(hint.cap_s, hint.reason);
    bound(this.nextOutputEdge(t) - t, 'output-edge');
    bound(this.nextEdge(t) - t, 'schedule-edge');
    bound(this.total_s - t, 'end');
    for (const f of this.faults) for (const e of [f.from_s, f.to_s]) if (e > t + 1e-9) bound(e - t, 'fault-edge');
    const since = t - this.lastEventT;
    if (since < o.settle_s) bound(Math.max(o.dtMin_s, 1), 'settle');
    else if (since < 6 * o.settle_s) bound(Math.max(o.dtMin_s, 5), 'settle');
    // stimulus activity (one forward scan, stops at the first violation)
    const pvActive = !!p.pv && (p.pv.fw.mode !== 'off' || p.pv.fw.startCounting);
    const windActive = !!p.wt && (p.wt.gen.omega > 0.5 || p.wt.gen.v_ms > 2);
    if (windActive) bound(o.windActiveMax_s, 'wind-active');
    if ((pvActive || windActive) && dt > o.dtMin_s) {
      const lim = this.scanLimit(t, dt, pvActive, windActive);
      bound(lim.span, lim.why);
    }
    // ladder: round down to 1-2-5 values so the histogram stays readable and steps align (never below dtMin)
    dt = Math.max(Math.min(dt, o.dtMax_s), Math.min(o.dtMin_s, this.total_s - t));
    this.limiter[why] = (this.limiter[why] ?? 0) + 1; this.lastWhy = why;
    return dt;
  }
  private nextOutputEdge(t: number): number { const I = this.opts.outputInterval_s; return (Math.floor(t / I + 1e-9) + 1) * I; }

  /** Largest span <= maxSpan for which the stimulus change stays below the thresholds. */
  private scanLimit(t: number, maxSpan: number, pv: boolean, wind: boolean): { span: number; why: string } {
    const o = this.opts;
    const r = this.stim.changeLimit(t, maxSpan, pv ? Math.max(o.relG * this.win.g, o.absG_Wm2) : Infinity, wind ? o.dV_ms : Infinity);
    return r.violated ? { span: Math.max(o.dtMin_s, r.span), why: r.what } : { span: maxSpan, why: 'free' };
  }

  /** Advance one adaptive step. Returns the step length. */
  step(): number {
    const t0 = nowMs();
    const p = this.plant, t = this.t_s;
    this.updateSchedule(t);
    this.updateFaults(t);
    const dt = this.chooseDt(t);
    const w = this.stim.window(t, t + dt, this.win);
    p.setEnv({ g_Wm2: w.g, ta_C: w.ta, v_ms: w.v, rho: w.rho });
    const nEv = p.c.eventLog.length;
    const r = p.step(dt);
    if (r.maxResidual_A > this.worst.residual_A) this.worst = { t_s: t, residual_A: r.maxResidual_A, flags: [...r.flags], dt_s: dt, limiter: this.lastWhy };
    if (p.pv) this.eStab_J += p.pv.cc1.solvedStabiliser_W(r.sol.v[p.nodes.pvIn]) * dt;
    this.steps++; this.maxRes = Math.max(this.maxRes, r.maxResidual_A); this.maxIt = Math.max(this.maxIt, r.maxIterations);
    if (r.flags.includes('nonconverged')) this.nonconv++;
    if (r.flags.includes('gmin')) this.gmin++;
    if (r.flags.includes('event-storm')) this.storms++;
    const key = Math.round(dt * 1000) / 1000;
    this.hist.set(key, (this.hist.get(key) ?? 0) + 1);
    this.dtPrev = dt;
    // event bookkeeping: any new log entry, a tier change or a firmware mode change restarts the settle clock
    const tier = p.mgr.tier();
    if (p.c.eventLog.length !== nEv || tier !== this.lastTier) { this.lastEventT = p.c.t_s; this.evCount += p.c.eventLog.length - nEv; }
    this.lastTier = tier;
    this.lastSol = r.sol; this.record(r.sol, dt, w);
    this.wallMs += nowMs() - t0;
    return dt;
  }

  private record(sol: import('./solver/types').Solution, dt: number, w: StimWindow): void {
    const p = this.plant, v = this.vals;
    const bus = p.nodes.bus;
    v[0] = sol.v[bus]; v[1] = p.pack.i_A(sol);
    let s = 0, cmin = Infinity; for (const c of p.pack.cells) s += c.soc; v[2] = s / p.pack.cells.length;
    const cv = p.pack.cellVoltages_V(sol); for (let i = 0; i < cv.length; i++) if (cv[i] < cmin) cmin = cv[i];
    v[3] = p.st.socEst;
    if (p.pv) { const r = p.pv.cc1.readings(sol); v[4] = r.pin_W; v[5] = r.pout_W; v[13] = MODE1[p.pv.fw.mode] ?? 0; } else { v[4] = v[5] = v[13] = 0; }
    if (p.wt) { const r = p.wt.gen.readings(sol); v[6] = r.pRect_W; v[7] = p.c.get('RD').readings(sol).p_W; v[14] = MODE2[p.wt.fw.mode] ?? 0; v[15] = r.rpm; } else { v[6] = v[7] = v[14] = v[15] = 0; }
    v[8] = Math.max(0, sol.v[p.nodes.lb]) * Math.max(0, p.c.get<import('./components').Shunt>('Sh4').readings(sol).i_A);
    v[9] = p.pack.t_C; v[10] = w.g; v[11] = w.v; v[12] = w.ta; v[16] = cmin; v[17] = p.mgr.tier(); v[18] = dt;
    const a = this.acc;
    for (let i = 0; i < v.length; i++) { a.sum[i] += v[i] * dt; if (v[i] < a.min[i]) a.min[i] = v[i]; if (v[i] > a.max[i]) a.max[i] = v[i]; }
    this.accT += dt; this.sumV += w.v * dt;
    if (this.accT >= this.opts.outputInterval_s - 1e-9 || this.done) this.flush();
  }
  private flush(): void {
    if (this.outIdx >= this.nOut || this.accT <= 0) return;
    const a = this.acc, i0 = this.outIdx;
    CHANNELS.forEach((n, i) => {
      this.mean[n][i0] = a.sum[i] / this.accT;
      if (this.minS[n]) { this.minS[n][i0] = a.min[i]; this.maxS[n][i0] = a.max[i]; }
    });
    this.tOut[i0] = this.t_s - this.accT / 2;
    a.sum.fill(0); a.min.fill(Infinity); a.max.fill(-Infinity); this.accT = 0; this.outIdx++;
  }

  runUntil(t_s: number, onProgress?: (t: number) => void): void {
    const end = Math.min(t_s, this.total_s);
    let k = 0;
    while (this.t_s < end - 1e-9) { this.step(); if (onProgress && (++k & 1023) === 0) onProgress(this.t_s); }
  }
  run(onProgress?: (t: number) => void): RunResult { this.runUntil(this.total_s, onProgress); return this.result(); }

  result(): RunResult {
    const p = this.plant;
    const led = (id: string) => p.c.ledger.get(id)!;
    const J2Wh = 1 / 3600;
    let pshT = 0, pshA = 0;
    const nd = Math.ceil(this.total_s / 86400);
    for (let d = 0; d < nd; d++) { try { const s = this.stim.dayStats(d); pshT += s.pshTarget_h; pshA += s.psh_h; } catch { /* released */ } }
    const cl = p.c.closure();
    let cable = 0; for (const c of p.c.comps) if (/cable|^Sh\d/i.test(c.id)) cable += p.c.ledger.get(c.id)!.loss_J;
    const loads = ['L1', 'L3', 'L4', 'L5', 'L6'].reduce((a, id) => a + (p.c.byId.has(id) ? led(id).eIn_J : 0), 0);
    const sum: RunSummary = {
      simulated_s: this.t_s, wall_ms: this.wallMs, steps: this.steps, meanDt_s: this.steps ? this.t_s / this.steps : 0,
      dtHistogram: Object.fromEntries([...this.hist.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v])),
      limiter: { ...this.limiter }, worstStep: this.worst, maxResidual_A: this.maxRes, maxIterations: this.maxIt, nonconverged: this.nonconv, gminSteps: this.gmin, eventStorms: this.storms,
      closureRelError: cl.relError,
      energyWh: {
        pvDelivered: p.pv ? this.sumFlow('pCc1Out_W') / 3600 : 0,
        windDelivered: p.wt ? this.sumFlow('pWindRect_W') / 3600 : 0,
        loadsConsumed: loads * J2Wh, batteryNet: led('BT1').dStored_J * J2Wh, cc1Loss: p.pv ? (led('CC1').loss_J - this.eStab_J) * J2Wh : 0, dump: p.wt ? led('RD').loss_J * J2Wh : 0, cableAndShunt: cable * J2Wh,
      },
      harvestedCc1_Wh: p.pv ? p.pv.fw.harvested_Wh : 0,
      cc1StabiliserWh: this.eStab_J * J2Wh,
      stimulus: { source: this.stim.source, pshTarget_h: pshT / Math.max(nd, 1), pshActual_h: pshA / Math.max(nd, 1), meanWind_ms: this.t_s > 0 ? this.sumV / this.t_s : 0 },
      events: this.evCount,
    };
    const n = this.outIdx;
    const cut = <T extends Float32Array | Float64Array>(a: T): T => a.subarray(0, n) as T;
    const mean = {} as Record<Channel, Float32Array>; for (const c of CHANNELS) mean[c] = cut(this.mean[c]);
    const mn: Partial<Record<Channel, Float32Array>> = {}, mx: Partial<Record<Channel, Float32Array>> = {};
    for (const c of MINMAX) { mn[c] = cut(this.minS[c]); mx[c] = cut(this.maxS[c]); }
    return { interval_s: this.opts.outputInterval_s, t_s: cut(this.tOut), mean, min: mn, max: mx, events: p.c.eventLog.slice(), summary: sum };
  }
  /** Time integral (J per W-channel, i.e. W*s) of a mean channel over the stored intervals plus the open one. */
  private sumFlow(ch: Channel): number {
    const i = this.ch.get(ch)!;
    let s = this.acc.sum[i];
    const I = this.opts.outputInterval_s;
    const m = this.mean[ch]; for (let k = 0; k < this.outIdx; k++) s += m[k] * I;
    return s;
  }
}

/** Convenience: build, run to the end and return the result. */
export function runDetailed(params: SimParams, o: RunOptions = {}, onProgress?: (t: number) => void): RunResult { return new DetailedRun(params, o).run(onProgress); }
export { airDensity };
