import { Component } from './base';
import { Pwl } from './pwl';
import { Rng } from '../../prng';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { CircuitEvent, LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';
import { Diode, Switch } from './passive';
import type { Circuit } from '../solver/circuit';

/** Per-cell LiFePO4 OCV, 21 points, ASSUMED generic shape (flat plateau, steep top and bottom). */
/** Table above soc 0; below it the cell voltage collapses at OD_SLOPE V per unit soc (ASSUMED), so charge that is not there cannot be drawn. */
const OD_SLOPE = 40;
class CellOcv extends Pwl {
  value(s: number): number { return s < 0 ? Math.max(0, this.y[0] + OD_SLOPE * s) : super.value(s); }
  integral(s: number): number {
    if (s >= 0) return super.integral(s);
    const s0 = -this.y[0] / OD_SLOPE, x = Math.max(s, s0);
    return this.y[0] * x + 0.5 * OD_SLOPE * x * x;
  }
}
export const LFP_OCV = new CellOcv(
  [0, 0.02, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.93, 0.95, 0.97, 0.98, 0.99, 0.995, 1],
  [2.9, 3.0, 3.1, 3.2, 3.225, 3.24, 3.26, 3.28, 3.29, 3.3, 3.31, 3.33, 3.34, 3.35, 3.38, 3.4, 3.45, 3.49, 3.54, 3.58, 3.62],
);

export interface PackParams {
  series: number; capacity_Ah: number; r0_ohm: number; r1_ohm: number; tau1_s: number; r2_ohm: number; tau2_s: number; coulombicEff: number; soc0: number;
  capSpread: number; r0Spread: number; socSpread: number; seed: number;
  /** Arrhenius constant for R0, K (assumed). R0(T) = R0ref exp(B (1/T - 1/Tref)). */
  arrheniusB_K: number; cth_JperK: number; rth_KperW: number; bleed_A: number;
}
/** Per-CELL values; pack = series x. ASSUMED. */
export const defaultPackParams = (): PackParams => ({
  series: 4, capacity_Ah: 20, r0_ohm: 0.00625, r1_ohm: 0.003, tau1_s: 20, r2_ohm: 0.005, tau2_s: 300, coulombicEff: 0.99, soc0: 0.8,
  capSpread: 0.02, r0Spread: 0.05, socSpread: 0.015, seed: 7, arrheniusB_K: 2000, cth_JperK: 2500, rth_KperW: 3, bleed_A: 0.06,
});

interface Cell { cap_Ah: number; r0: number; soc: number; v1: number; v2: number; bleed: boolean; throughput_Ah: number }

/** Usable capacity fraction vs temperature (reported only; ASSUMED shape). */
export function capacityFactor(t_C: number): number { return Math.max(0.3, Math.min(1, 0.7 + 0.012 * (t_C + 10))); }

/**
 * Cell-resolved LiFePO4 pack, 4S: each cell has its own OCV(soc), R0(T), two RC pairs, coulombic efficiency (charge only) and an
 * optional passive balancing bleed. Terminal relation per step (i = pack charging current, ib = bleed): see BatteryEcm.
 * No hysteresis and no ageing yet (listed as deferred in the Phase 2 report).
 */
export class BatteryPack extends Component {
  cells: Cell[];
  t_C = 25;
  ta_C = 25;
  heat_W = 0;
  constructor(id: string, plus: number, minus: number, readonly p: PackParams = defaultPackParams()) {
    super(id, [plus, minus], 1, true);
    const rng = Rng.stream(p.seed, 11);
    this.cells = Array.from({ length: p.series }, () => ({
      cap_Ah: p.capacity_Ah * (1 + p.capSpread * rng.normal()), r0: p.r0_ohm * (1 + p.r0Spread * rng.normal()),
      soc: Math.min(1, Math.max(0, p.soc0 + p.socSpread * rng.normal())), v1: 0, v2: 0, bleed: false, throughput_Ah: 0,
    }));
  }
  private r0T(c: Cell): number { return c.r0 * Math.exp(this.p.arrheniusB_K * (1 / (this.t_C + 273.15) - 1 / 298.15)); }
  private cq(c: Cell): number { return c.cap_Ah * 3600; }
  private ech(c: Cell, s: number): number { return LFP_OCV.integral(s); }
  private ib(c: Cell): number { return c.bleed ? this.p.bleed_A : 0; }
  private dsoc(c: Cell, ik: number, dt: number): number { return ((ik > 0 ? this.p.coulombicEff : 1) * ik * dt) / this.cq(c); }
  private oavg(c: Cell, ik: number, dt: number): number {
    const d = this.dsoc(c, ik, dt);
    return LFP_OCV.mean(c.soc, c.soc + d);
  }
  private kap(tau: number, dt: number): number { const b = 1 - Math.exp(-dt / tau); return (tau * b) / Math.max(dt, 1e-12); }
  /** Cell terminal voltage and its derivative wrt the pack current for the present iterate. */
  private cellV(c: Cell, i: number, dt: number): { v: number; dv: number } {
    const ik = i - this.ib(c);
    const k1 = this.kap(this.p.tau1_s, dt), k2 = this.kap(this.p.tau2_s, dt);
    const rs = this.r0T(c) + this.p.r1_ohm * (1 - k1) + this.p.r2_ohm * (1 - k2);
    const e = this.oavg(c, ik, dt) - c.v1 * k1 - c.v2 * k2;
    const h = 1e-6;
    const de = (this.oavg(c, ik + h, dt) - this.oavg(c, ik - h, dt)) / (2 * h);
    return { v: e + rs * ik, dv: rs + de };
  }
  stamp(sys: System, sol: Solution, dt: number): void {
    const i0 = sol.br[this.branch0];
    let v = 0, dv = 0;
    for (const c of this.cells) { const r = this.cellV(c, i0, dt); v += r.v; dv += r.dv; }
    sys.vs(this.branch0, this.nodes[0], this.nodes[1], v - dv * i0, dv);
  }
  i_A(sol: Solution): number { return sol.br[this.branch0]; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const i = this.i_A(sol);
    const eta = this.p.coulombicEff;
    const eIn = vd(sol, this.nodes[0], this.nodes[1]) * i * dt;
    let loss = 0, stored = 0;
    for (const c of this.cells) {
      const ik = i - this.ib(c);
      const d = this.dsoc(c, ik, dt);
      const oa = this.oavg(c, ik, dt);
      const id = -ik;
      const rcLoss = (tau: number, r: number, v: number) => {
        const b = 1 - Math.exp(-dt / tau), kk = this.kap(tau, dt);
        const vavg = v * kk + id * r * (1 - kk);
        const vnew = v * (1 - b) + b * r * id;
        const c1 = tau / r;
        const dE = 0.5 * c1 * (vnew * vnew - v * v);
        return { loss: vavg * id * dt - dE, dE };
      };
      const a = rcLoss(this.p.tau1_s, this.p.r1_ohm, c.v1), b = rcLoss(this.p.tau2_s, this.p.r2_ohm, c.v2);
      const vcell = this.cellV(c, i, dt).v;
      loss += this.r0T(c) * ik * ik * dt + a.loss + b.loss + (ik > 0 ? (1 - eta) * oa * ik * dt : 0);
      stored += this.cq(c) * d * oa + a.dE + b.dE;
      // bleed resistor: energy leaves the cell terminals and is dissipated outside the cell
      loss += vcell * this.ib(c) * dt;
    }
    return { ...zeroLedger(), eIn_J: eIn, loss_J: loss, dStored_J: stored };
  }
  advance(dt: number, sol: Solution): void {
    const i = this.i_A(sol);
    let heat = 0;
    for (const c of this.cells) {
      const ik = i - this.ib(c);
      const b1 = 1 - Math.exp(-dt / this.p.tau1_s), b2 = 1 - Math.exp(-dt / this.p.tau2_s);
      const oa = this.oavg(c, ik, dt);
      const k1 = this.kap(this.p.tau1_s, dt), k2 = this.kap(this.p.tau2_s, dt);
      const id = -ik;
      const v1avg = c.v1 * k1 + id * this.p.r1_ohm * (1 - k1), v2avg = c.v2 * k2 + id * this.p.r2_ohm * (1 - k2);
      void oa;
      heat += this.r0T(c) * ik * ik;
      // dissipated part of the RC branches (average power over the step)
      const e1 = v1avg * id * dt - 0.5 * (this.p.tau1_s / this.p.r1_ohm) * ((c.v1 * (1 - b1) + b1 * this.p.r1_ohm * id) ** 2 - c.v1 ** 2);
      const e2 = v2avg * id * dt - 0.5 * (this.p.tau2_s / this.p.r2_ohm) * ((c.v2 * (1 - b2) + b2 * this.p.r2_ohm * id) ** 2 - c.v2 ** 2);
      heat += (e1 + e2) / dt + (ik > 0 ? (1 - this.p.coulombicEff) * oa * ik : 0);
      c.soc += this.dsoc(c, ik, dt);
      c.v1 = c.v1 * (1 - b1) + b1 * this.p.r1_ohm * id;
      c.v2 = c.v2 * (1 - b2) + b2 * this.p.r2_ohm * id;
      c.throughput_Ah += Math.abs(ik) * dt / 3600;
    }
    this.heat_W = heat;
    const tau = this.p.cth_JperK * this.p.rth_KperW;
    const tInf = this.ta_C + heat * this.p.rth_KperW;
    this.t_C = tInf + (this.t_C - tInf) * Math.exp(-dt / tau);
  }
  snapshot(): unknown { return { c: this.cells.map((c) => ({ ...c })), t: this.t_C, h: this.heat_W }; }
  restore(s: unknown): void { const o = s as { c: Cell[]; t: number; h: number }; this.cells = o.c.map((c) => ({ ...c })); this.t_C = o.t; this.heat_W = o.h; }
  /** Pack energy stored relative to soc 0, J (for tests). */
  storedEnergy_J(): number { return this.cells.reduce((a, c) => a + this.cq(c) * LFP_OCV.integral(c.soc) + 0.5 * (this.p.tau1_s / this.p.r1_ohm) * c.v1 ** 2 + 0.5 * (this.p.tau2_s / this.p.r2_ohm) * c.v2 ** 2, 0); }
  /** Cell terminal voltages at the solved pack current, V (what the BMS measures, before sensor effects). */
  cellVoltages_V(sol: Solution): number[] { const i = this.i_A(sol); return this.cells.map((c) => this.cellV(c, i, 1e-3).v); }
  readings(sol: Solution): Record<string, number> {
    const i = this.i_A(sol);
    const cv = this.cellVoltages_V(sol);
    const out: Record<string, number> = {
      v_V: vd(sol, this.nodes[0], this.nodes[1]), i_A: i, p_W: vd(sol, this.nodes[0], this.nodes[1]) * i, t_C: this.t_C, heat_W: this.heat_W,
      soc: this.cells.reduce((a, c) => Math.min(a, c.soc), 1), socMean: this.cells.reduce((a, c) => a + c.soc, 0) / this.cells.length,
      throughput_Ah: this.cells.reduce((a, c) => a + c.throughput_Ah, 0) / this.cells.length, capacityFactor: capacityFactor(this.t_C),
    };
    cv.forEach((v, k) => { out[`cell${k + 1}_V`] = v; out[`cell${k + 1}_soc`] = this.cells[k].soc; out[`cell${k + 1}_bleed`] = this.cells[k].bleed ? 1 : 0; });
    return out;
  }
}

export interface BmsParams {
  ovCell_V: number; ovRecover_V: number; uvCell_V: number; uvRecover_V: number; delay_s: number;
  chgOc_A: number; dsgOc_A: number; shortCircuit_A: number; chgTempMin_C: number; chgTempMax_C: number; dsgTempMax_C: number;
  balanceStart_V: number; balanceDelta_V: number; fetRon_ohm: number;
  /** Short-circuit trip delay, s (ASSUMED 300 us; protection ICs are typically in the 100-500 us range, to be verified for the real BMS). */
  scDelay_s: number;
}
export const defaultBmsParams = (): BmsParams => ({
  ovCell_V: 3.65, ovRecover_V: 3.55, uvCell_V: 2.5, uvRecover_V: 2.8, delay_s: 1, chgOc_A: 25, dsgOc_A: 40, shortCircuit_A: 150,
  chgTempMin_C: 0, chgTempMax_C: 55, dsgTempMax_C: 65, balanceStart_V: 3.45, balanceDelta_V: 0.01, fetRon_ohm: 0.002, scDelay_s: 3e-4,
});

/** Charge and discharge MOSFET pair: switch in parallel with a body diode each. Nodes: pack+ (p), mid (m), terminal (t). */
export class BmsFets {
  readonly dfetSw: Switch; readonly cfetSw: Switch; readonly dfetD: Diode; readonly cfetD: Diode;
  constructor(c: Circuit, id: string, p: number, m: number, t: number, ron = 0.002) {
    // discharge current flows p -> m -> t; D-FET off blocks discharge (its body diode passes charging m -> p),
    // C-FET off blocks charge (its body diode passes discharging m -> t)
    this.dfetSw = c.add(new Switch(`${id}.D`, p, m, true, ron));
    this.dfetD = c.add(new Diode(`${id}.Dbody`, m, p));
    this.cfetSw = c.add(new Switch(`${id}.C`, m, t, true, ron));
    this.cfetD = c.add(new Diode(`${id}.Cbody`, m, t));
  }
}

export type BmsState = 'ok' | 'ov' | 'uv' | 'chgOc' | 'dsgOc' | 'short' | 'chgTemp' | 'dsgTemp';

/** BMS controller: protection with delays and recovery, MOSFET commands as topology events, passive top balancing. */
export class Bms {
  chargeOn = true; dischargeOn = true;
  flags = new Set<BmsState>();
  private tm: Record<string, number> = {};
  constructor(readonly pack: BatteryPack, readonly fets: BmsFets, readonly p: BmsParams = defaultBmsParams()) {}
  /** True while any protection delay timer is running (the stepper then keeps steps short). */
  get busy(): boolean { for (const k in this.tm) if (this.tm[k] > 0) return true; return false; }
  private timer(key: string, cond: boolean, dt: number): number { this.tm[key] = cond ? (this.tm[key] ?? 0) + dt : 0; return this.tm[key]; }
  update(circuit: Circuit, sol: Solution, dt: number, ambientOrCellT_C = this.pack.t_C): CircuitEvent[] {
    const p = this.p;
    const ev: CircuitEvent[] = [];
    const cv = this.pack.cellVoltages_V(sol);
    const i = this.pack.i_A(sol);
    const vmax = Math.max(...cv), vmin = Math.min(...cv);
    const t = ambientOrCellT_C;
    const set = (flag: BmsState, on: boolean, kind: string) => { if (on && !this.flags.has(flag)) { this.flags.add(flag); ev.push({ t_s: circuit.t_s, component: 'BMS', kind, detail: flag }); } if (!on) this.flags.delete(flag); };
    // short circuit: trips after scDelay_s; at normal plant steps (>= 0.1 s) that is within the same step
    if (this.timer('sc', Math.abs(i) > p.shortCircuit_A, dt) >= p.scDelay_s - 1e-12) { set('short', true, 'trip'); this.dischargeOn = false; this.chargeOn = false; }
    if (this.timer('ov', vmax >= p.ovCell_V, dt) >= p.delay_s) set('ov', true, 'trip');
    if (this.flags.has('ov') && vmax <= p.ovRecover_V) set('ov', false, 'recover');
    if (this.timer('uv', vmin <= p.uvCell_V, dt) >= p.delay_s) set('uv', true, 'trip');
    if (this.flags.has('uv') && vmin >= p.uvRecover_V) set('uv', false, 'recover');
    if (this.timer('coc', i > p.chgOc_A, dt) >= 2 * p.delay_s) set('chgOc', true, 'trip');
    if (this.timer('doc', -i > p.dsgOc_A, dt) >= 2 * p.delay_s) set('dsgOc', true, 'trip');
    set('chgTemp', t < p.chgTempMin_C || t > p.chgTempMax_C, t < p.chgTempMin_C ? 'inhibit' : 'trip');
    set('dsgTemp', t > p.dsgTempMax_C, 'trip');
    if (this.flags.has('chgOc') && Math.abs(i) < 0.5) set('chgOc', false, 'recover');
    if (this.flags.has('dsgOc') && Math.abs(i) < 0.5) set('dsgOc', false, 'recover');
    if (!this.flags.has('short')) {
      this.chargeOn = !(this.flags.has('ov') || this.flags.has('chgOc') || this.flags.has('chgTemp'));
      this.dischargeOn = !(this.flags.has('uv') || this.flags.has('dsgOc') || this.flags.has('dsgTemp'));
    }
    // top balancing: bleed the highest cells while the pack is high
    this.pack.cells.forEach((c, k) => { c.bleed = vmax > p.balanceStart_V && cv[k] > p.balanceStart_V && cv[k] - vmin > p.balanceDelta_V; });
    // FET commands (topology events at the step boundary)
    for (const [sw, on, name] of [[this.fets.cfetSw, this.chargeOn, 'C-FET'], [this.fets.dfetSw, this.dischargeOn, 'D-FET']] as const) {
      if (sw.closed !== on) { for (const e of sw.set(on)) ev.push({ ...e, component: `BMS.${name}`, t_s: circuit.t_s }); }
    }
    circuit.eventLog.push(...ev);
    return ev;
  }
}
