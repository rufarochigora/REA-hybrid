import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';
import { Resistor } from './passive';

/**
 * Two-conductor cable segment (positive AND negative rail). R = rho20 (1 + 0.00393 (T - 20)) L / S per conductor,
 * lumped thermal node  C dT/dt = I^2 R_total - (T - Ta)/Rth. Nodes: a+, b+, a-, b-.
 */
export class Cable extends Component {
  t_C = 25;
  ta_C = 25;
  readonly cth_JperK: number;
  readonly rth_KperW: number;
  constructor(id: string, ap: number, bp: number, an: number, bn: number, readonly len_m: number, readonly area_mm2: number,
    readonly ampacity_A: number, opts: { cthPerMetre?: number; rthPerMetre?: number } = {}) {
    super(id, [ap, bp, an, bn]);
    // ASSUMED lumped thermal properties per metre of twin cable (copper + insulation)
    this.cth_JperK = (opts.cthPerMetre ?? 20 * area_mm2) * len_m;
    this.rth_KperW = (opts.rthPerMetre ?? 12) / len_m;
  }
  /** Resistance of one conductor at the present temperature, ohm. */
  rOne_ohm(t = this.t_C): number { return (0.0172 * (1 + 0.00393 * (t - 20)) * this.len_m) / this.area_mm2; }
  stamp(sys: System): void {
    const g = 1 / this.rOne_ohm();
    sys.g(this.nodes[0], this.nodes[1], g);
    sys.g(this.nodes[2], this.nodes[3], g);
  }
  current_A(sol: Solution): number { return vd(sol, this.nodes[0], this.nodes[1]) / this.rOne_ohm(); }
  advance(dt: number, sol: Solution): void {
    const i = this.current_A(sol);
    const p = i * i * 2 * this.rOne_ohm();
    const tau = this.cth_JperK * this.rth_KperW;
    const tInf = this.ta_C + p * this.rth_KperW;
    this.t_C = tInf + (this.t_C - tInf) * Math.exp(-dt / tau);
  }
  snapshot(): unknown { return this.t_C; }
  restore(s: unknown): void { this.t_C = s as number; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const i = this.current_A(sol);
    const e = i * i * 2 * this.rOne_ohm() * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: e };
  }
  readings(sol: Solution): Record<string, number> {
    const i = this.current_A(sol);
    const dv = vd(sol, this.nodes[0], this.nodes[1]) + vd(sol, this.nodes[3], this.nodes[2]);
    return { i_A: i, dropTotal_V: dv, loss_W: i * i * 2 * this.rOne_ohm(), t_C: this.t_C, ampacityPct: (100 * Math.abs(i)) / this.ampacity_A };
  }
}

/** Current shunt: real resistance from its rating (assumed 75 mV at rated current), burden voltage in the circuit. */
export class Shunt extends Resistor {
  constructor(id: string, a: number, b: number, readonly rated_A: number, readonly ratedDrop_V = 0.075) { super(id, a, b, ratedDrop_V / rated_A, 'loss'); }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    return { i_A: v / this.r_ohm, drop_mV: v * 1000, p_W: (v * v) / this.r_ohm };
  }
}
