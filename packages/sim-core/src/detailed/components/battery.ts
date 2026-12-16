import { Component } from './base';
import { Pwl } from './pwl';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';

/**
 * Per-cell LiFePO4 OCV, ASSUMED generic shape (flat plateau, steep ends). To be replaced by the 21-point, temperature
 * dependent curve in Phase 2.
 */
export const CELL_OCV = new Pwl(
  [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1],
  [2.8, 3.1, 3.2, 3.24, 3.26, 3.28, 3.29, 3.3, 3.31, 3.33, 3.34, 3.38, 3.55],
);

export interface BatteryParams {
  series: number; capacity_Ah: number; r0_ohm: number; r1_ohm: number; tau1_s: number; coulombicEff: number; soc0: number;
}
export const defaultBatteryParams = (): BatteryParams => ({ series: 4, capacity_Ah: 20, r0_ohm: 0.025, r1_ohm: 0.012, tau1_s: 20, coulombicEff: 0.99, soc0: 0.8 });

/**
 * Pack equivalent circuit (Phase 1: lumped pack, one RC pair). Terminal relation over a step dt, i = charging current into +:
 *   V = Oavg(soc0, i) - V1*tau*b/dt + (R0 + R1*(1 - tau*b/dt)) * i,   b = 1 - exp(-dt/tau)
 * where Oavg is the mean OCV over the step, so the energy bookkeeping closes exactly (see ledger()).
 * Coulombic efficiency applies on charge only; every other loss comes from R0 and the RC branch (no double counting).
 */
export class BatteryEcm extends Component {
  soc: number;
  v1_V = 0; // polarisation voltage, positive on discharge
  lastOavg_V = 0;
  constructor(id: string, a: number, b: number, readonly p: BatteryParams = defaultBatteryParams()) {
    super(id, [a, b], 1, true);
    this.soc = p.soc0;
  }
  private get cq_C(): number { return this.p.capacity_Ah * 3600; }
  private ech(s: number): number { return this.p.series * CELL_OCV.integral(s); }
  ocv_V(s = this.soc): number { return this.p.series * CELL_OCV.value(s); }
  private dsoc(i: number, dt: number): number { return ((i > 0 ? this.p.coulombicEff : 1) * i * dt) / this.cq_C; }
  private oavg(i: number, dt: number): number {
    const d = this.dsoc(i, dt);
    return this.p.series * CELL_OCV.mean(this.soc, this.soc + d);
  }
  private k(dt: number): number { const b = 1 - Math.exp(-dt / this.p.tau1_s); return (this.p.tau1_s * b) / Math.max(dt, 1e-12); }
  stamp(sys: System, sol: Solution, dt: number): void {
    const ik = sol.br[this.branch0];
    const h = 1e-6;
    const e0 = this.oavg(ik, dt);
    const de = (this.oavg(ik + h, dt) - this.oavg(ik - h, dt)) / (2 * h);
    const kk = this.k(dt);
    const rser = this.p.r0_ohm + this.p.r1_ohm * (1 - kk) + de;
    const e = e0 - this.v1_V * kk - de * ik;
    sys.vs(this.branch0, this.nodes[0], this.nodes[1], e, rser);
  }
  /** Charging current into + terminal (A). */
  i_A(sol: Solution): number { return sol.br[this.branch0]; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const i = this.i_A(sol);
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const eta = this.p.coulombicEff;
    const d = this.dsoc(i, dt);
    const oa = this.oavg(i, dt);
    const id = -i; // discharge-positive
    const b = 1 - Math.exp(-dt / this.p.tau1_s);
    const kk = this.k(dt);
    const v1avg = this.v1_V * kk + id * this.p.r1_ohm * (1 - kk);
    const v1new = this.v1_V * (1 - b) + b * this.p.r1_ohm * id;
    const c1 = this.p.tau1_s / this.p.r1_ohm;
    const eRcIn = v1avg * id * dt;
    const dRc = 0.5 * c1 * (v1new * v1new - this.v1_V * this.v1_V);
    const dChemJ = this.cq_C * d * oa;
    const coulombic = i > 0 ? (1 - eta) * oa * i * dt : 0;
    return {
      ...zeroLedger(),
      eIn_J: v * i * dt,
      loss_J: this.p.r0_ohm * i * i * dt + (eRcIn - dRc) + coulombic,
      dStored_J: dChemJ + dRc,
    };
  }
  advance(dt: number, sol: Solution): void {
    const i = this.i_A(sol);
    const b = 1 - Math.exp(-dt / this.p.tau1_s);
    this.lastOavg_V = this.oavg(i, dt);
    this.soc += this.dsoc(i, dt);
    this.v1_V = this.v1_V * (1 - b) + b * this.p.r1_ohm * -i;
  }
  snapshot(): unknown { return { s: this.soc, v: this.v1_V }; }
  restore(s: unknown): void { const o = s as { s: number; v: number }; this.soc = o.s; this.v1_V = o.v; }
  /** Stored energy (J) relative to soc = 0 including polarisation capacitor, for ledger tests. */
  storedEnergy_J(): number { return this.cq_C * this.ech(this.soc) + 0.5 * (this.p.tau1_s / this.p.r1_ohm) * this.v1_V ** 2; }
  readings(sol: Solution): Record<string, number> {
    const i = this.i_A(sol);
    return {
      v_V: vd(sol, this.nodes[0], this.nodes[1]), i_A: i, p_W: vd(sol, this.nodes[0], this.nodes[1]) * i,
      soc: this.soc, ocv_V: this.ocv_V(), v1_V: this.v1_V, socOutOfRange: this.soc < 0 || this.soc > 1 ? 1 : 0,
    };
  }
}
