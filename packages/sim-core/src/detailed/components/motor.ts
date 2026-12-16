import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';

/** Brushed DC motor with fan/pump law T = k w^2. Inductance neglected. Backward Euler: stable at any dt; inrush is only resolved for dt << J R / Ke^2. */
export class DcMotor extends Component {
  omega = 0;
  constructor(id: string, a: number, readonly r: number, readonly ke: number, readonly k: number, readonly J: number) { super(id, [a, 0], 0, true); }
  private eval(v: number, dt: number) {
    const b = this.J / dt + (this.ke * this.ke) / this.r;
    const c = (this.J * this.omega) / dt + (this.ke * Math.max(v, 0)) / this.r;
    const w = (2 * c) / (b + Math.sqrt(b * b + 4 * this.k * c));
    const i = (v - this.ke * w) / this.r;
    const g = (1 - (this.ke * this.ke) / this.r / (b + 2 * this.k * w)) / this.r;
    return { w, i, g };
  }
  stamp(sys: System, sol: Solution, dt: number): void {
    const n = this.nodes[0], v = vd(sol, n, 0), e = this.eval(v, dt);
    sys.g(n, 0, e.g);
    sys.cur(n, 0, e.i - e.g * v);
  }
  advance(dt: number, sol: Solution): void { this.omega = this.eval(vd(sol, this.nodes[0], 0), dt).w; }
  snapshot(): unknown { return this.omega; }
  restore(s: unknown): void { this.omega = s as number; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], 0), { w, i } = this.eval(v, dt);
    const stored = 0.5 * this.J * (w * w - this.omega * this.omega);
    const useful = this.k * w * w * w * dt;
    const eIn = v * i * dt;
    return { ...zeroLedger(), eIn_J: eIn, consumed_J: useful, dStored_J: stored, loss_J: eIn - useful - stored }; // copper + numerical damping
  }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], 0), { w, i } = this.eval(v, 1e-3);
    return { v_V: v, i_A: i, p_W: v * i, rpm: (w * 60) / (2 * Math.PI) };
  }
}

/** Reference motors for sizing (ASSUMED winding and inertia at the reference power; the rest follows from the rating). */
export const FAN_MOTOR_REF = { P0_W: 12, r0_ohm: 1.6, ke: 0.04, J0: 2e-5 };
export const PUMP_MOTOR_REF = { P0_W: 25, r0_ohm: 0.7, ke: 0.035, J0: 4e-5 };

/**
 * Size a brushed DC motor driving a fan/pump law load (T = k w^2) so that it draws `P_W` at the nominal bus voltage `V_V`.
 * Scaling from the reference: current scales with power, so winding resistance scales as 1/P (same per-unit copper loss and back-EMF ratio),
 * inertia as P; the speed constant ke is kept. The load constant k then follows from the steady state at V_V:
 *   I = P/V,  w = (V - r I)/ke,  k = ke I / w^2.
 * Starting current (V/r) and the stall current therefore scale with the rating, as they would for a larger motor of the same design.
 */
export function sizeMotor(P_W: number, V_V: number, ref: { P0_W: number; r0_ohm: number; ke: number; J0: number }): { r: number; ke: number; k: number; J: number } {
  const P = Math.max(P_W, 0.01), scale = P / ref.P0_W;
  const r = ref.r0_ohm / scale, I = P / V_V, w = (V_V - r * I) / ref.ke;
  if (!(w > 0)) throw new Error(`motor of ${P_W} W cannot run from ${V_V} V with the reference winding`);
  return { r, ke: ref.ke, k: (ref.ke * I) / (w * w), J: ref.J0 * scale };
}
