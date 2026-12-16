import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { CircuitEvent, LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';

const G_OFF = 1e-9; // open-circuit leakage (S), keeps the matrix non-singular

/** Linear resistor. role 'load' counts its energy as useful consumption; 'loss' as heat. */
export class Resistor extends Component {
  constructor(id: string, a: number, b: number, public r_ohm: number, readonly role: 'load' | 'loss' = 'loss') { super(id, [a, b]); }
  stamp(sys: System): void { sys.g(this.nodes[0], this.nodes[1], 1 / this.r_ohm); }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const e = ((v * v) / this.r_ohm) * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: this.role === 'loss' ? e : 0, consumed_J: this.role === 'load' ? e : 0 };
  }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    return { v_V: v, i_A: v / this.r_ohm, p_W: (v * v) / this.r_ohm };
  }
}

/** Ideal EMF with series resistance. Terminal current positive when delivering from node a (+). */
export class DcSource extends Component {
  constructor(id: string, a: number, b: number, public emf_V: number, public rs_ohm = 0) { super(id, [a, b], 1); }
  stamp(sys: System): void { sys.vs(this.branch0, this.nodes[0], this.nodes[1], this.emf_V, this.rs_ohm); }
  /** Delivered current (A) out of the + terminal. */
  private iOut(sol: Solution): number { return -sol.br[this.branch0]; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const i = this.iOut(sol);
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    return { ...zeroLedger(), eIn_J: -v * i * dt, sourced_J: this.emf_V * i * dt, loss_J: i * i * this.rs_ohm * dt };
  }
  readings(sol: Solution): Record<string, number> {
    const i = this.iOut(sol);
    return { v_V: vd(sol, this.nodes[0], this.nodes[1]), i_A: i, p_W: vd(sol, this.nodes[0], this.nodes[1]) * i };
  }
}

/** Switch / isolator / relay contact: contact resistance when closed, leakage when open. */
export class Switch extends Component {
  constructor(id: string, a: number, b: number, public closed = true, public rOn_ohm = 1e-3) { super(id, [a, b]); }
  stamp(sys: System): void { sys.g(this.nodes[0], this.nodes[1], this.closed ? 1 / this.rOn_ohm : G_OFF); }
  set(closed: boolean): CircuitEvent[] {
    if (closed === this.closed) return [];
    this.closed = closed;
    return [{ t_s: 0, component: this.id, kind: closed ? 'closed' : 'opened' }];
  }
  snapshot(): unknown { return this.closed; }
  restore(s: unknown): void { this.closed = s as boolean; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const g = this.closed ? 1 / this.rOn_ohm : G_OFF;
    const e = v * v * g * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: e };
  }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const g = this.closed ? 1 / this.rOn_ohm : G_OFF;
    return { closed: this.closed ? 1 : 0, i_A: v * g, contactDrop_V: v };
  }
}

export type FuseState = 'intact' | 'prearc' | 'blown';

/**
 * Blade-type fuse with I^2 t accumulation. Melting integral x in [0,1]:
 *   dx/dt = (i^2 - Ihold^2) / Kt   when i > Ihold,   dx/dt = -x/tauCool otherwise.
 * Ihold = holdFactor*I_n, Kt chosen so that 2*I_n blows in tBlow2x seconds. All ASSUMED (ISO 8820-like, to be verified).
 */
export class Fuse extends Component {
  x = 0;
  state: FuseState = 'intact';
  private trip = false;
  readonly iHold_A: number;
  readonly kt: number;
  readonly r_ohm: number;
  constructor(id: string, a: number, b: number, readonly rating_A: number, opts: { holdFactor?: number; tBlow2x_s?: number; tauCool_s?: number; rPerAmp?: number } = {}) {
    super(id, [a, b]);
    const hf = opts.holdFactor ?? 1.1;
    this.iHold_A = hf * rating_A;
    this.kt = (opts.tBlow2x_s ?? 5) * ((2 * rating_A) ** 2 - this.iHold_A ** 2);
    this.tauCool = opts.tauCool_s ?? 30;
    this.r_ohm = (opts.rPerAmp ?? 0.075) / rating_A;
  }
  private tauCool: number;
  stamp(sys: System): void { sys.g(this.nodes[0], this.nodes[1], this.state === 'blown' ? G_OFF : 1 / this.r_ohm); }
  advance(dt: number, sol: Solution): void {
    if (this.state === 'blown') return;
    const i = vd(sol, this.nodes[0], this.nodes[1]) / this.r_ohm;
    const i2 = i * i;
    if (i2 > this.iHold_A ** 2) this.x += ((i2 - this.iHold_A ** 2) / this.kt) * dt;
    else this.x *= Math.exp(-dt / this.tauCool);
    if (this.x >= 1) this.trip = true;
    else this.state = this.x > 0.5 ? 'prearc' : 'intact';
  }
  pending(): boolean { return this.trip; }
  commit(): CircuitEvent[] {
    this.trip = false; this.state = 'blown'; this.x = 1;
    return [{ t_s: 0, component: this.id, kind: 'blown', detail: `${this.rating_A} A fuse melted` }];
  }
  snapshot(): unknown { return { x: this.x, s: this.state, t: this.trip }; }
  restore(s: unknown): void { const o = s as { x: number; s: FuseState; t: boolean }; this.x = o.x; this.state = o.s; this.trip = o.t; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const g = this.state === 'blown' ? G_OFF : 1 / this.r_ohm;
    const e = v * v * g * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: e };
  }
  /** Time to blow at the present current, s (Infinity when below the hold current). */
  timeToBlow_s(i_A: number): number { const d = i_A * i_A - this.iHold_A ** 2; return d > 0 ? ((1 - this.x) * this.kt) / d : Infinity; }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const i = this.state === 'blown' ? v * G_OFF : v / this.r_ohm;
    return { i_A: i, iOverRating: Math.abs(i) / this.rating_A, i2tConsumedPct: 100 * this.x, blown: this.state === 'blown' ? 1 : 0, timeToBlow_s: this.timeToBlow_s(i) };
  }
}

/** Shockley diode with series resistance folded into the exponent limit (nonlinear, Newton companion). */
export class Diode extends Component {
  constructor(id: string, a: number, b: number, readonly is_A = 1e-9, readonly n = 1.8, readonly vt_V = 0.025852) { super(id, [a, b], 0, true); }
  private iv(v: number): { i: number; g: number } {
    const nvt = this.n * this.vt_V;
    const vc = Math.min(v, 1.2); // exponent limiting, linear continuation above
    const e = Math.exp(vc / nvt);
    let i = this.is_A * (e - 1);
    const g = (this.is_A * e) / nvt;
    if (v > vc) i += g * (v - vc);
    return { i, g };
  }
  stamp(sys: System, sol: Solution): void {
    const [a, b] = this.nodes;
    const v = vd(sol, a, b);
    const { i, g } = this.iv(v);
    sys.g(a, b, g);
    sys.cur(a, b, i - g * v);
  }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const e = v * this.iv(v).i * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: e };
  }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    return { v_V: v, i_A: this.iv(v).i };
  }
}

/** Constant-power load (DC-DC converter input, LED driver): i = P/v above vMin, resistive below (nonlinear). */
export class ConstantPowerLoad extends Component {
  constructor(id: string, a: number, b: number, public p_W: number, readonly vMin_V = 6) { super(id, [a, b], 0, true); }
  private f(v: number): { i: number; g: number } {
    if (v >= this.vMin_V) return { i: this.p_W / v, g: -this.p_W / (v * v) };
    const k = this.p_W / (this.vMin_V * this.vMin_V); // continuous at vMin, brown-out: P falls as V^2
    return { i: k * Math.max(v, 0), g: k };
  }
  stamp(sys: System, sol: Solution): void {
    const [a, b] = this.nodes;
    const v = vd(sol, a, b);
    const { i, g } = this.f(v);
    sys.g(a, b, g);
    sys.cur(a, b, i - g * v);
  }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const e = v * this.f(v).i * dt;
    return { ...zeroLedger(), eIn_J: e, consumed_J: e };
  }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const i = this.f(v).i;
    return { v_V: v, i_A: i, p_W: v * i, brownOut: v < this.vMin_V ? 1 : 0 };
  }
}
