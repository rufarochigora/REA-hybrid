import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { CircuitEvent, LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';
import type { Wt1Gen } from './wind';

/** Relay with coil load, pull-in/drop-out voltages, operate/release times (exact event times by bisection) and contact state. */
export class Relay extends Component {
  energised = false;
  drive = true;
  private timer = 0;
  private flip = false;
  constructor(id: string, a: number, b: number, readonly opts: { normallyClosed: boolean; rCoil_ohm?: number; pullIn_V?: number; dropOut_V?: number; tOperate_s?: number; tRelease_s?: number } = { normallyClosed: false }) { super(id, [a, b]); }
  private get rc(): number { return this.opts.rCoil_ohm ?? 160; }
  contactClosed(): boolean { return this.opts.normallyClosed ? !this.energised : this.energised; }
  stamp(sys: System): void { sys.g(this.nodes[0], this.nodes[1], this.drive ? 1 / this.rc : 1e-9); }
  advance(dt: number, sol: Solution): void {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const pi = this.opts.pullIn_V ?? 9, dro = this.opts.dropOut_V ?? 4;
    const wantOn = this.drive && v >= pi, wantOff = !this.drive || v <= dro;
    if ((!this.energised && wantOn) || (this.energised && wantOff)) {
      this.timer += dt;
      if (this.timer >= (this.energised ? (this.opts.tRelease_s ?? 0.005) : (this.opts.tOperate_s ?? 0.01))) this.flip = true;
    } else this.timer = 0;
  }
  pending(): boolean { return this.flip; }
  commit(): CircuitEvent[] {
    this.flip = false; this.timer = 0; this.energised = !this.energised;
    return [{ t_s: 0, component: this.id, kind: this.energised ? 'energised' : 'released', detail: this.contactClosed() ? 'contact closed' : 'contact open' }];
  }
  snapshot(): unknown { return { e: this.energised, t: this.timer, f: this.flip }; }
  restore(s: unknown): void { const o = s as { e: boolean; t: number; f: boolean }; this.energised = o.e; this.timer = o.t; this.flip = o.f; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const e = v * v * (this.drive ? 1 / this.rc : 1e-9) * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: e };
  }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    return { coilV_V: v, coilI_A: v * (this.drive ? 1 / this.rc : 1e-9), energised: this.energised ? 1 : 0, contactClosed: this.contactClosed() ? 1 : 0 };
  }
}

/** RD dump load switched by PWM: average-value model g = duty / (RD + Rds_on); thermal node against its rating. */
export class DumpLoad extends Component {
  duty = 0;
  t_C = 25;
  ta_C = 25;
  private dutySolved: number | null = null;
  constructor(id: string, node: number, readonly rd_ohm = 1.5, readonly rating_W = 200, readonly ron_ohm = 0.01, readonly cth_JperK = 400, readonly rth_KperW = 0.25) { super(id, [node, 0]); }
  private g(): number { return this.duty / (this.rd_ohm + this.ron_ohm); }
  stamp(sys: System): void { sys.g(this.nodes[0], 0, this.g() + 1e-12); }
  power_W(sol: Solution): number { const v = vd(sol, this.nodes[0], 0); return v * v * this.g(); }
  advance(dt: number, sol: Solution): void {
    this.dutySolved = this.duty;
    const p = this.power_W(sol);
    const tau = this.cth_JperK * this.rth_KperW;
    const tInf = this.ta_C + p * this.rth_KperW;
    this.t_C = tInf + (this.t_C - tInf) * Math.exp(-dt / tau);
  }
  snapshot(): unknown { return this.t_C; }
  restore(s: unknown): void { this.t_C = s as number; }
  ledger(dt: number, sol: Solution): LedgerEntry { const e = this.power_W(sol) * dt; return { ...zeroLedger(), eIn_J: e, loss_J: e }; }
  readings(sol: Solution): Record<string, number> { const v = vd(sol, this.nodes[0], 0), d = this.dutySolved ?? this.duty; const p = (v * v * d) / (this.rd_ohm + this.ron_ohm); return { duty: d, p_W: p, t_C: this.t_C, overload: p > this.rating_W ? 1 : 0 }; }
}

export interface Cc2FwParams { sample_s: number; vSet_V: number; kp: number; ki: number; vOv_V: number; ovDelay_s: number; iLimit_A: number; vTripWind_ms: number; vReleaseWind_ms: number; releaseDwell_s: number; coilMinV: number }
export const defaultCc2FwParams = (): Cc2FwParams => ({ sample_s: 0.1, vSet_V: 14.4, kp: 0.1, ki: 0.3, vOv_V: 16, ovDelay_s: 1, iLimit_A: 8.3, vTripWind_ms: 15, vReleaseWind_ms: 12, releaseDwell_s: 120, coilMinV: 9 });
export type Cc2Mode = 'charging' | 'regulating' | 'dumping' | 'braked';

/** CC2 firmware (direct + dump topology): PI shunt regulator on RD, K0 brake commands. Fail-safe: loss of coil power applies the brake. */
export class Cc2Firmware {
  mode: Cc2Mode = 'charging';
  private integ = 0;
  private tSample = -Infinity;
  private ovT = 0; private ocT = 0; private braking = false; private tBrake = 0;
  constructor(readonly wt: Wt1Gen, readonly k0: Relay, readonly dump: DumpLoad, readonly p: Cc2FwParams = defaultCc2FwParams()) {}
  snapshot() { return { m: this.mode, i: this.integ, ts: this.tSample, ov: this.ovT, oc: this.ocT, b: this.braking, tb: this.tBrake, d: this.dump.duty }; }
  restore(s: ReturnType<Cc2Firmware['snapshot']>) { this.mode = s.m; this.integ = s.i; this.tSample = s.ts; this.ovT = s.ov; this.ocT = s.oc; this.braking = s.b; this.tBrake = s.tb; this.dump.duty = s.d; }
  /** vdc: rectified bus voltage at CC2, idc: turbine current, vWind: measured wind speed. */
  update(t: number, m: { vdc: number; idc: number; vWind: number }): CircuitEvent[] {
    const ev: CircuitEvent[] = [];
    const p = this.p;
    if (t - this.tSample < p.sample_s - 1e-9) return ev;
    const ds = this.tSample === -Infinity ? p.sample_s : t - this.tSample;
    this.tSample = t;
    if (m.vdc > p.vOv_V) this.ovT += ds; else this.ovT = 0;
    if (m.idc > 1.5 * p.iLimit_A) this.ocT += ds; else this.ocT = 0;
    const trip = this.ovT >= p.ovDelay_s || this.ocT >= 2 || m.vWind >= p.vTripWind_ms;
    if (trip && !this.braking) { this.braking = true; this.tBrake = t; ev.push({ t_s: t, component: 'CC2', kind: 'brake', detail: this.ovT >= p.ovDelay_s ? 'over-voltage' : this.ocT >= 2 ? 'over-current' : 'wind trip' }); }
    if (this.braking && t - this.tBrake >= p.releaseDwell_s && m.vWind < p.vReleaseWind_ms && m.vdc < p.vOv_V - 1.5) { this.braking = false; ev.push({ t_s: t, component: 'CC2', kind: 'brake-release' }); }
    // coil is powered unless a brake is commanded; (dead bus => coil drops => K0 closes => rotor braked, independent of the ESP32)
    this.k0.drive = !this.braking;
    if (this.braking || this.wt.swBBrake) { this.dump.duty = 0; this.integ = 0; this.mode = 'braked'; return ev; }
    const e = m.vdc - p.vSet_V;
    // the integrator step is limited to 0.25 s so that kp + ki*ds stays below the stability limit (about 0.28) when the plant step is coarse; (Phase 5)
    this.integ = Math.min(1, Math.max(0, this.integ + p.ki * e * Math.min(ds, 0.25)));
    this.dump.duty = Math.min(1, Math.max(0, p.kp * e + this.integ));
    this.mode = this.dump.duty > 0.9 ? 'dumping' : this.dump.duty > 0.02 ? 'regulating' : 'charging';
    if (!this.k0.energised && !this.braking) this.mode = 'braked';
    return ev;
  }
}
