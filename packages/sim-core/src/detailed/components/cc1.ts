import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { CircuitEvent, LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';

export interface Cc1Params {
  ratedOut_A: number; rcond_ohm: number; ksw: number; kdiode_WperA: number; pfixed_W: number; iqSleep_A: number;
  uvlo_V: number; ctlGain_S: number; rth_KperW: number; cth_JperK: number; tDerateStart_C: number; tDerateEnd_C: number; vinMax_V: number;
}
/** ASSUMED loss budget, tuned so peak efficiency is ~96-97 % and ~90-93 % at 10 % of rated output current. */
export const defaultCc1Params = (): Cc1Params => ({
  ratedOut_A: 15, rcond_ohm: 0.025, ksw: 0.004, kdiode_WperA: 0.1, pfixed_W: 1.2, iqSleep_A: 0.005, uvlo_V: 8, ctlGain_S: 60,
  rth_KperW: 8, cth_JperK: 60, tDerateStart_C: 70, tDerateEnd_C: 90, vinMax_V: 26,
});

const sp = (x: number, w: number): number => (x > 12 * w ? x : w * Math.log1p(Math.exp(x / w))); // smooth ReLU
/** Newton stabiliser strength (A per V above Vref) and the voltage at which it saturates. Mutable only for experiments/tests. */
export const CC1_STAB = { k: 0.001, vsat: Infinity };
const sig = (x: number): number => 1 / (1 + Math.exp(-Math.max(-60, Math.min(60, x))));

/**
 * CC1 buck MPPT charge controller, average-value model (no switching ripple). The input draws current to hold Vin near the
 * firmware reference Vref; the output delivers P_out = P_in - P_loss (loss budget below) and is limited by the output current
 * limit and by the constant-voltage setpoint. Reverse current is blocked (Iin >= 0, Iout >= 0) at night.
 */
export class Cc1Converter extends Component {
  enabled = false;
  vref_V = 16;
  ioutMax_A = 15;
  voutSet_V = 14.2;
  ta_C = 25;
  tHs_C = 25;
  private derate = 1;
  /** Controller outputs that were in force for the last solved interval (the firmware changes them afterwards). */
  private applied: { enabled: boolean; vref_V: number; ioutMax_A: number; voutSet_V: number } | null = null;
  constructor(id: string, nIn: number, nOut: number, readonly p: Cc1Params = defaultCc1Params()) { super(id, [nIn, nOut], 0, true); }

  private loss_W(iout: number, vin: number): number {
    const u = sig((vin - this.p.uvlo_V) / 0.5);
    return u * this.p.pfixed_W + this.p.rcond_ohm * iout * iout + this.p.ksw * vin * iout + this.p.kdiode_WperA * iout;
  }
  /** Port currents: iin = current drawn from the input node, iout = current delivered into the output node (negative = quiescent sink). */
  ports(vin: number, vout: number): { iin: number; iout: number } {
    if (!this.enabled) return { iin: 0, iout: -this.p.iqSleep_A * sig((vout - 5) / 0.5) };
    const vi = Math.max(vin, 2), vo = Math.max(vout, 5);
    // input demand saturates smoothly at 1.5x the rated power-stage current (hardware current limit)
    const imaxIn = (1.5 * this.p.ratedOut_A * vo) / vi;
    const iinCtl = imaxIn * Math.tanh((this.p.ctlGain_S * sp(vin - this.vref_V, 0.02)) / imaxIn);
    const pin = vi * iinCtl;
    // 1e-5 A/V leak keeps the slope non-zero when Vin is far below Vref (Newton start from 0 V); energy-consistent because iin is derived from iout
    // softplus (0.05 W) instead of max(0, .): the stage delivers nothing when the input power is below its losses, without a slope kink
    const ioutCtl = sp(pin - this.loss_W(pin / vo, vi), 0.05) / vo + 1e-5 * vi;
    // CV limit: C1 cubic smoothstep over a 0.4 V window that reaches exactly zero at the set-point (the earlier logistic had a long tail, and at 0.03 V width
    // it stalled Newton at cloud-edge recoveries; a wider logistic let the bus run away with the battery disconnected)
    const xv = Math.min(1, Math.max(0, (this.voutSet_V - vout) / 0.4));
    const iCap = this.ioutMax_A * this.derate * xv * xv * (3 - 2 * xv);
    const iout = ioutCtl * iCap / Math.pow(Math.pow(ioutCtl, 10) + Math.pow(iCap, 10), 0.1 / 1) || 0;
    // input current follows the controller demand, and is reduced only when the OUTPUT limits (CV / current limit / derating); below the
    // loss floor the stage simply stalls (Phase 5 fix: the earlier form kept drawing the fixed loss from a collapsing PV node -> no solution at 40-100 W/m2)
    const iinOut = (vo * iout + this.loss_W(iout, vi)) / vi;
    const e = 0.1; // A
    const iin = 0.5 * (iinCtl + iinOut - Math.sqrt((iinCtl - iinOut) * (iinCtl - iinOut) + e * e));
    return { iin: Math.max(iin, 0) + this.stabiliserA(vin), iout };
  }
  /**
   * Newton stabiliser (a numerical device, NOT a physical load). When the iterate is far above Vref and the demand is saturated or output-limited,
   * iin is nearly flat and Newton walks away from the cliff at Vref; a small slope above Vref points it back. It is part of the port function
   * (so the Jacobian is exact and Newton stays quadratic: a Jacobian-only version creeps near the MPP/CV tangency, see Phase 6b report), but its
   * magnitude is bounded: at most `k * vsat` amperes. `stabiliserW()` reports its power so it can be read, and bounded, rather than hidden.
   */
  stabiliserA(vin: number): number { const x = sp(vin - this.vref_V, 0.05); return CC1_STAB.k * (Number.isFinite(CC1_STAB.vsat) ? CC1_STAB.vsat * Math.tanh(x / CC1_STAB.vsat) : x); }
  stamp(sys: System, sol: Solution): void {
    const [ni, no] = this.nodes;
    const vi = vd(sol, ni, 0), vo = vd(sol, no, 0);
    const h = 1e-4;
    const f0 = this.ports(vi, vo);
    const fi = this.ports(vi + h, vo), fib = this.ports(vi - h, vo), fo = this.ports(vi, vo + h), fob = this.ports(vi, vo - h);
    const a = (fi.iin - fib.iin) / (2 * h), b = (fo.iin - fob.iin) / (2 * h);
    const c = (fi.iout - fib.iout) / (2 * h), d = (fo.iout - fob.iout) / (2 * h);
    // input: sink iin from ni to ground
    sys.gm(ni, 0, ni, 0, a); sys.gm(ni, 0, no, 0, b); sys.cur(ni, 0, f0.iin - a * vi - b * vo);
    // output: source iout from ground into no
    sys.gm(0, no, ni, 0, c); sys.gm(0, no, no, 0, d); sys.cur(0, no, f0.iout - c * vi - d * vo);
  }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const { iin, iout } = this.ports(vd(sol, this.nodes[0], 0), vd(sol, this.nodes[1], 0));
    const e = (vd(sol, this.nodes[0], 0) * iin - vd(sol, this.nodes[1], 0) * iout) * dt;
    return { ...zeroLedger(), eIn_J: e, loss_J: e };
  }
  advance(dt: number, sol: Solution): void {
    this.applied = { enabled: this.enabled, vref_V: this.vref_V, ioutMax_A: this.ioutMax_A, voutSet_V: this.voutSet_V };
    const { iin, iout } = this.ports(vd(sol, this.nodes[0], 0), vd(sol, this.nodes[1], 0));
    const ploss = vd(sol, this.nodes[0], 0) * iin - vd(sol, this.nodes[1], 0) * iout;
    const tau = this.p.rth_KperW * this.p.cth_JperK;
    const tInf = this.ta_C + ploss * this.p.rth_KperW;
    this.tHs_C = tInf + (this.tHs_C - tInf) * Math.exp(-dt / tau);
    this.derate = Math.max(0, Math.min(1, (this.p.tDerateEnd_C - this.tHs_C) / (this.p.tDerateEnd_C - this.p.tDerateStart_C)));
  }
  snapshot(): unknown { return { t: this.tHs_C, d: this.derate }; }
  restore(s: unknown): void { const o = s as { t: number; d: number }; this.tHs_C = o.t; this.derate = o.d; }
  /** Efficiency of the power stage at a given output current, input and output voltage (for curves and tests). */
  efficiency(iout: number, vin: number, vout: number): number { const l = this.loss_W(iout, vin); return (vout * iout) / (vout * iout + l); }
  /** Power taken by the numerical stabiliser at the solved point, W (uses the vref that was in force for the solved interval). */
  solvedStabiliser_W(vin: number): number {
    if (!this.applied || !this.applied.enabled) return 0;
    const now = this.vref_V; this.vref_V = this.applied.vref_V;
    const w = vin * this.stabiliserA(vin);
    this.vref_V = now;
    return w;
  }
  /** Port currents at the solved point, using the controller outputs that produced that solution. */
  solvedPorts(vin: number, vout: number): { iin: number; iout: number } {
    const a = this.applied;
    if (!a) return this.ports(vin, vout);
    const now = { enabled: this.enabled, vref_V: this.vref_V, ioutMax_A: this.ioutMax_A, voutSet_V: this.voutSet_V };
    Object.assign(this, a);
    const r = this.ports(vin, vout);
    Object.assign(this, now);
    return r;
  }
  readings(sol: Solution): Record<string, number> {
    const vi = vd(sol, this.nodes[0], 0), vo = vd(sol, this.nodes[1], 0);
    const { iin, iout } = this.solvedPorts(vi, vo);
    const pin = vi * iin, pout = vo * iout, pStab = this.solvedStabiliser_W(vi);
    // efficiency of the power stage: the numerical stabiliser (pStab_W, bounded by k * (Vin - Vref) * Vin) is not converter loss
    const pinStage = pin - pStab;
    return {
      vin_V: vi, iin_A: iin, pin_W: pin, pStab_W: pStab, vout_V: vo, iout_A: iout, pout_W: pout, eta: pinStage > 0.5 ? pout / pinStage : 0,
      duty: vi > 0 ? Math.min(1, vo / vi) : 0, tHeatsink_C: this.tHs_C, derating: this.derate < 1 ? 1 : 0, vref_V: this.vref_V,
    };
  }
}

export type Cc1Mode = 'off' | 'startup' | 'bulk' | 'absorb' | 'float';

export interface Cc1FwParams {
  sample_s: number; pnoStep_V: number; vabs_V: number; vfloat_V: number; tailA: number; absorbMax_s: number; startMarginV: number; startDelay_s: number;
  chargeMaxA: number; lowTempInhibit_C: number; vocFraction: number; algorithm: 'po' | 'inccond';
}
export const defaultCc1FwParams = (): Cc1FwParams => ({
  sample_s: 1, pnoStep_V: 0.15, vabs_V: 14.2, vfloat_V: 13.5, tailA: 1.0, absorbMax_s: 7200, startMarginV: 1.5, startDelay_s: 20,
  chargeMaxA: 15, lowTempInhibit_C: 0, vocFraction: 0.8, algorithm: 'po',
});

/** CC1 firmware: discrete-time MPPT (P&O or incremental conductance) and charge state machine, run every `sample_s`. */
export class Cc1Firmware {
  mode: Cc1Mode = 'off';
  private tMode = 0;
  private tSample = -Infinity;
  private pLast = 0; private vLast = 0; private iLast = 0;
  private dir = 1;
  private vocMeas = 0;
  private cnt = { start: 0, tail: 0, off: 0, recharge: 0, cv: 0 };
  harvested_Wh = 0;
  /** Phase 5: shift register of the last 8 P&O direction reversals and whether the last sample was tracking (not output-limited). */
  private revHist = 0; private trackingNow = false;
  /** True while the MPPT is actively perturbing (enabled, not output-limited). */
  get tracking(): boolean { return this.trackingNow && this.c.enabled; }
  /** True when P&O sits in its limit cycle (>= 3 reversals in the last 8 samples). */
  /** True while the start-delay counter of the 'off' state is running (sun is up, converter not yet started). */
  get startCounting(): boolean { return this.mode === 'off' && this.cnt.start > 0; }
  get settled(): boolean { let n = 0; for (let b = this.revHist; b; b &= b - 1) n++; return n >= 3; }
  constructor(readonly c: Cc1Converter, readonly p: Cc1FwParams = defaultCc1FwParams()) {}
  snapshot() { return { m: this.mode, tm: this.tMode, ts: this.tSample, p: this.pLast, v: this.vLast, i: this.iLast, d: this.dir, voc: this.vocMeas, cnt: { ...this.cnt }, h: this.harvested_Wh, rh: this.revHist, tk: this.trackingNow }; }
  restore(s: ReturnType<Cc1Firmware['snapshot']>) { this.mode = s.m; this.tMode = s.tm; this.tSample = s.ts; this.pLast = s.p; this.vLast = s.v; this.iLast = s.i; this.dir = s.d; this.vocMeas = s.voc; this.cnt = { ...s.cnt }; this.harvested_Wh = s.h; this.revHist = s.rh; this.trackingNow = s.tk; }
  private go(m: Cc1Mode, t: number, ev: CircuitEvent[]): void { if (m !== this.mode) ev.push({ t_s: t, component: this.c.id, kind: `mode:${m}`, detail: `from ${this.mode}` }); this.mode = m; this.tMode = t; }

  /** Call once per electrical step with the (measured) signals from the previous solution. Returns mode-change events. */
  update(t: number, dt: number, m: { vin: number; iin: number; vout: number; iout: number; tBat_C: number; ioutStage?: number }): CircuitEvent[] {
    const ev: CircuitEvent[] = [];
    const iStage = m.ioutStage ?? m.iout;
    if (iStage > 0) this.harvested_Wh += (m.vout * iStage * dt) / 3600;
    if (t - this.tSample < this.p.sample_s - 1e-9) return ev;
    const ds = t - (this.tSample === -Infinity ? t - this.p.sample_s : this.tSample);
    this.tSample = t;
    const c = this.c, p = this.p;
    const coldInhibit = m.tBat_C < p.lowTempInhibit_C;
    if (this.mode === 'off') {
      c.enabled = false;
      this.vocMeas = m.vin; // converter off: input node floats to the PV open-circuit voltage
      if (!coldInhibit && m.vin > m.vout + p.startMarginV) this.cnt.start += ds; else this.cnt.start = 0;
      if (this.cnt.start >= p.startDelay_s) { this.go('startup', t, ev); this.cnt.start = 0; }
      return ev;
    }
    c.enabled = true;
    if (coldInhibit || m.vin > c.p.vinMax_V) { c.enabled = false; this.go('off', t, ev); return ev; }
    if (this.mode === 'startup') {
      c.vref_V = Math.max(m.vout + 1.5, p.vocFraction * this.vocMeas);
      c.ioutMax_A = p.chargeMaxA; c.voutSet_V = p.vabs_V + 0.1;
      this.pLast = 0; this.vLast = m.vin; this.iLast = m.iin;
      this.go('bulk', t, ev);
      return ev;
    }
    // ---- mode-specific limits
    if (this.mode === 'bulk') { c.ioutMax_A = p.chargeMaxA; c.voutSet_V = p.vabs_V; }
    if (this.mode === 'absorb') { c.ioutMax_A = p.chargeMaxA; c.voutSet_V = p.vabs_V; }
    if (this.mode === 'float') { c.ioutMax_A = p.chargeMaxA; c.voutSet_V = p.vfloat_V; }
    // ---- MPPT (frozen while the output limits the power)
    const limited = m.vout >= c.voutSet_V - 0.15 || m.iout >= 0.97 * c.ioutMax_A;
    this.trackingNow = !limited;
    if (!limited) {
      const pw = m.vin * m.iin;
      if (p.algorithm === 'po') {
        const rev = pw < this.pLast; this.revHist = ((this.revHist << 1) | (rev ? 1 : 0)) & 0xff;
        if (rev) this.dir = -this.dir;
        c.vref_V += this.dir * p.pnoStep_V;
      } else {
        const dV = m.vin - this.vLast, dI = m.iin - this.iLast;
        const inc = Math.abs(dV) < 1e-4 ? (Math.abs(dI) < 1e-4 ? 0 : (dI > 0 ? 1 : -1)) : dI / dV + m.iin / m.vin;
        if (inc !== 0) this.dir = inc > 0 ? 1 : -1;
        c.vref_V += this.dir * p.pnoStep_V * (Math.abs(inc) < 0.02 ? 0 : 1);
      }
      this.pLast = pw; this.vLast = m.vin; this.iLast = m.iin;
    }
    c.vref_V = Math.min(c.p.vinMax_V - 1, Math.max(m.vout + 1.0, c.vref_V));
    // ---- state transitions
    if (this.mode === 'bulk') {
      if (m.vout >= p.vabs_V - 0.1) this.cnt.cv += ds; else this.cnt.cv = 0;
      if (this.cnt.cv >= 5) { this.go('absorb', t, ev); this.cnt.cv = 0; this.cnt.tail = 0; }
    } else if (this.mode === 'absorb') {
      if (m.iout < p.tailA) this.cnt.tail += ds; else this.cnt.tail = 0;
      if (this.cnt.tail >= 60 || t - this.tMode >= p.absorbMax_s) { this.go('float', t, ev); this.cnt.recharge = 0; }
    } else if (this.mode === 'float') {
      if (m.vout < p.vfloat_V - 0.25 && m.iout >= 0.9 * c.ioutMax_A) this.cnt.recharge += ds; else this.cnt.recharge = 0;
      if (this.cnt.recharge >= 120) this.go('bulk', t, ev);
    }
    // night / no power: input collapses to the output voltage
    if (m.vin < m.vout + 0.5) this.cnt.off += ds; else this.cnt.off = 0;
    if (this.cnt.off >= 30) { c.enabled = false; this.go('off', t, ev); this.cnt.off = 0; }
    return ev;
  }
}
