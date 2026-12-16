import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { CircuitEvent, LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';
import type { Relay } from './cc2';
import { MAP_R, MAP_V_MAX, MAP_NV, MAP_I, MAP_KCU } from './rectifierMap';

/** ---------------------------------------------------------------- aerodynamics */
export interface RotorAero { cpMax: number; lambdaOpt: number; wHigh: number; cq0: number; lambdaStall: number }
/** ASSUMED analytic family: C1 join at lambdaOpt, runaway at lambdaOpt + wHigh, plus a low-speed (stall) torque term cq0. */
export const defaultRotorAero = (): RotorAero => ({ cpMax: 0.38, lambdaOpt: 6.5, wHigh: 4.5, cq0: 0.1, lambdaStall: 2 });

/** Power coefficient Cp(lambda) including the low-speed stall term (Cp = lambda * Cq). */
export function cpOfLambda(a: RotorAero, lambda: number): number {
  if (lambda <= 0) return 0;
  const x = lambda / a.lambdaOpt;
  const main = lambda <= a.lambdaOpt ? a.cpMax * x * x * Math.exp(2 * (1 - x)) : a.cpMax * Math.max(0, 1 - ((lambda - a.lambdaOpt) / a.wHigh) ** 2);
  const stall = lambda * a.cq0 * Math.exp(-((lambda / a.lambdaStall) ** 2));
  return main + stall;
}
/** Torque coefficient Cq = Cp / lambda (finite as lambda -> 0). */
export function cqOfLambda(a: RotorAero, lambda: number): number {
  if (lambda < 1e-9) return a.cq0;
  return cpOfLambda(a, lambda) / lambda;
}

/** ---------------------------------------------------------------- generator + rectifier */
export interface WtParams {
  rotorR_m: number; rho: number; J_kgm2: number; tStatic_Nm: number; tCoul_Nm: number; b_Nmsrad: number;
  poles: number; rs_ohm: number; ls_H: number; lambdaF_Wb: number; vf_V: number; rCable_ohm: number; kfeH: number; kfeE: number;
  furlStart_ms: number; furlWidth_ms: number; furlMax_rad: number; furlTau_s: number; dcmKappa: number; aero: RotorAero;
}

/** Back-EMF constant from the cut-in requirement: rectified (average) open-circuit voltage minus two diode drops equals vBat at omegaCut. */
export function deriveLambdaF(omegaCutRad_s: number, poles: number, vBat_V: number, vf_V: number): number {
  const wE = (poles / 2) * omegaCutRad_s;
  return (vBat_V + 2 * vf_V) / (((3 * Math.sqrt(3)) / Math.PI) * wE);
}

export const defaultWtParams = (rho = 1.02, rotorR_m = 0.575, cutIn_ms = 3.0): WtParams => {
  const R = rotorR_m;
  const aero = defaultRotorAero();
  const omegaCut = (5.5 * cutIn_ms) / R; // rotor speed at the 3 m/s effective cut-in, loaded TSR 5.5 (ASSUMED)
  const vf = 0.5;
  return {
    rotorR_m: R, rho, J_kgm2: 0.12 * (R / 0.575) ** 5, tStatic_Nm: 0.12, tCoul_Nm: 0.04, b_Nmsrad: 2e-4,
    poles: 12, rs_ohm: 0.15, ls_H: 0.0015, lambdaF_Wb: deriveLambdaF(omegaCut, 12, 12.8, vf), vf_V: vf,
    rCable_ohm: (0.0172 * 10) / 6, kfeH: 0.01, kfeE: 5e-5,
    furlStart_ms: 11, furlWidth_ms: 1, furlMax_rad: (75 * Math.PI) / 180, furlTau_s: 3, dcmKappa: 2, aero,
  };
};

/**
 * Rectified DC characteristic of a PMSG feeding a diode bridge into a DC bus at voltage vdc.
 * The three-phase bridge with source inductance (commutation overlap, discontinuous conduction) has no closed form that is accurate
 * over the whole range, so the characteristic is tabulated from a time-domain simulation of the bridge (scripts/genRectifierMap.ts,
 * 27 conduction states, exact diode logic) in dimensionless form and interpolated with a C1 bicubic (Catmull-Rom) scheme:
 *   I* = I wE L / E_pk = f(r, V*),  r = R / (wE L),  V* = (Vdc + 2 Vf) / E_pk,  E_pk = wE lambda_f.
 * The table is a numerical result of the model equations, not measured data. Outside r in [0.03, 25] the nearest row is used.
 */
function cr(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}
const LOG_R = MAP_R.map(Math.log);
const NR = LOG_R.length;
const NV1 = MAP_NV + 1;
const flat = (t: number[][]): Float64Array => { const f = new Float64Array(NR * NV1); for (let j = 0; j < NR; j++) for (let k = 0; k < NV1; k++) f[j * NV1 + k] = t[j][k]; return f; };
const FLAT_I = flat(MAP_I), FLAT_K = flat(MAP_KCU);
// result slots of lookupBoth (module-level to avoid allocating in the Newton inner loop)
let lkI = 0, lkK = 0;
const _rows = new Float64Array(4), _ci = new Float64Array(4), _ck = new Float64Array(4);
/** Bicubic (Catmull-Rom) lookup of both tables at (r, vs): same scheme as before, no closures, flat typed arrays. */
function lookupBoth(r: number, vs: number): void {
  const x = Math.min(Math.max(Math.log(r), LOG_R[0]), LOG_R[NR - 1]);
  let j = 0;
  while (j < NR - 2 && x > LOG_R[j + 1]) j++;
  const tr = (x - LOG_R[j]) / (LOG_R[j + 1] - LOG_R[j]);
  const u = Math.min(Math.max(vs / MAP_V_MAX, 0), 1) * MAP_NV;
  const k = Math.min(Math.floor(u), MAP_NV - 1);
  const tv = u - k;
  const c0 = Math.max(k - 1, 0), c1 = k, c2 = Math.min(k + 1, MAP_NV), c3 = Math.min(k + 2, MAP_NV);
  for (let q = 0; q < 4; q++) _rows[q] = Math.min(Math.max(j - 1 + q, 0), NR - 1) * NV1;
  const rows = _rows, ci = _ci, ck = _ck;
  for (let q = 0; q < 4; q++) {
    const o = rows[q];
    ci[q] = cr(FLAT_I[o + c0], FLAT_I[o + c1], FLAT_I[o + c2], FLAT_I[o + c3], tv);
    ck[q] = cr(FLAT_K[o + c0], FLAT_K[o + c1], FLAT_K[o + c2], FLAT_K[o + c3], tv);
  }
  lkI = cr(ci[0], ci[1], ci[2], ci[3], tr);
  lkK = cr(ck[0], ck[1], ck[2], ck[3], tr);
}
export interface RectPoint { idc: number; kcu: number }
export function rectifierPoint(p: WtParams, omegaM: number, vdc: number): RectPoint {
  const wE = (p.poles / 2) * omegaM;
  if (wE < 1e-9) return { idc: 0, kcu: 2 };
  const epk = wE * p.lambdaF_Wb;
  const vs = (vdc + 2 * p.vf_V) / epk;
  if (vs >= MAP_V_MAX) return { idc: 0, kcu: 2 };
  const r = (p.rs_ohm + p.rCable_ohm) / (wE * p.ls_H);
  lookupBoth(r, vs);
  const istar = Math.max(0, lkI);
  const kcu = Math.min(Math.max(lkK, 1), 6);
  return { idc: (istar * epk) / (wE * p.ls_H), kcu };
}
export function rectifierCurrent(p: WtParams, omegaM: number, vdc: number): number {
  return rectifierPoint(p, omegaM, vdc).idc;
}

/** Shorted-winding (brake) torque: Te = 1.5 p lambda_f^2 wE R / (R^2 + (wE Ls)^2). Peaks at wE = R/Ls. */
export function shortCircuitTorque(p: WtParams, omegaM: number, rLoop_ohm: number): number {
  const pp = p.poles / 2;
  const wE = pp * omegaM;
  return (1.5 * pp * p.lambdaF_Wb ** 2 * wE * rLoop_ohm) / (rLoop_ohm ** 2 + (wE * p.ls_H) ** 2);
}

interface Eval { omegaBar: number; omega1: number; idc: number; te: number; tm: number; tf: number; tfe: number; pCuDiode: number; pShort: number; stop: boolean; short: boolean; veff: number; lambda: number }

/**
 * WT1: rotor + PMSG + three-phase diode bridge as a nonlinear DC current source on the CC2 input node (DC+ vs ground).
 * Rotor speed is integrated with the implicit midpoint rule, so the electromechanical coupling is stable at 1 s steps and the
 * kinetic-energy change equals dt * omega_bar * T_net exactly (energy ledger closes). Static friction (bearing + cogging)
 * makes the start-up wind speed an output. Furling is a first-order-lagged smooth function of hub wind speed.
 */
export class Wt1Gen extends Component {
  omega = 0;
  psi = 0;
  stuck = true;
  private stopPending = false;
  v_ms = 0;
  s2Closed = true;
  swBBrake = false;
  k0: Relay | null = null;
  ta_C = 25;
  private lastIdc = 0;
  constructor(id: string, dcPlus: number, readonly p: WtParams = defaultWtParams()) { super(id, [dcPlus, 0], 0, true); }

  private area(): number { return Math.PI * this.p.rotorR_m ** 2; }
  private isShort(): { short: boolean; rLoop: number } {
    if (this.swBBrake) return { short: true, rLoop: this.p.rs_ohm + 0.002 };
    if (this.k0 && this.s2Closed && this.k0.contactClosed()) return { short: true, rLoop: this.p.rs_ohm + this.p.rCable_ohm + 0.01 };
    return { short: false, rLoop: 0 };
  }
  private tm(omega: number, veff: number): { tm: number; lambda: number } {
    if (veff < 1e-6) return { tm: 0, lambda: 0 };
    const lambda = (omega * this.p.rotorR_m) / veff;
    return { tm: 0.5 * this.p.rho * this.area() * this.p.rotorR_m * veff * veff * cqOfLambda(this.p.aero, lambda), lambda };
  }
  private tnet(w: number, vdc: number, veff: number, sh: { short: boolean; rLoop: number }) {
    const p = this.p;
    const { tm, lambda } = this.tm(w, veff);
    const tfe = p.kfeH + (w > 0 ? p.kfeE * w : 0); // iron loss torque: hysteresis (const) + eddy (~ w)
    const tf = p.tCoul_Nm * Math.tanh(w / 0.05) + p.b_Nmsrad * w;
    let idc = 0, te = 0, pCuDiode = 0, pShort = 0;
    if (sh.short) { te = shortCircuitTorque(p, w, sh.rLoop); pShort = te * w; }
    else if (this.s2Closed) {
      const rp = rectifierPoint(p, w, vdc);
      idc = rp.idc;
      const pCu = rp.kcu * (p.rs_ohm + p.rCable_ohm) * idc * idc; // 3 Irms^2 R from the simulated phase-current shape
      pCuDiode = 2 * p.vf_V * idc + pCu;
      te = w > 1e-9 ? ((vdc + 2 * p.vf_V) * idc + pCu) / w : 0;
    }
    const tfeEff = w > 0 ? tfe : 0;
    return { tn: tm - te - tf - tfeEff, tm, tf, tfe: tfeEff, idc, te, pCuDiode, pShort, lambda };
  }
  /** Solve the implicit-midpoint rotor equation for the present DC bus voltage. */
  private evalAt(vdc: number, dt: number): Eval {
    const sh0 = this.isShort();
    const c = this.cache;
    if (c && c.v === vdc && c.dt === dt && c.w === this.omega && c.psi === this.psi && c.vms === this.v_ms && c.stuck === this.stuck && c.short === sh0.short && c.rl === sh0.rLoop && c.s2 === this.s2Closed && c.rho === this.p.rho) return c.e;
    const e = this.evalAtRaw(vdc, dt);
    this.cache = { v: vdc, dt, w: this.omega, psi: this.psi, vms: this.v_ms, stuck: this.stuck, short: sh0.short, rl: sh0.rLoop, s2: this.s2Closed, rho: this.p.rho, e };
    return e;
  }
  private cache: { v: number; dt: number; w: number; psi: number; vms: number; stuck: boolean; short: boolean; rl: number; s2: boolean; rho: number; e: Eval } | null = null;
  private evalAtRaw(vdc: number, dt: number): Eval {
    const p = this.p;
    const veff = this.v_ms * Math.cos(this.psi);
    const sh = this.isShort();
    const w0 = this.omega;
    const f = (w: number) => (2 * p.J_kgm2 * (w - w0)) / dt - this.tnet(w, vdc, veff, sh).tn;
    let wBar = 0, stop = false;
    if (this.stuck) {
      const t0 = this.tm(0, veff).tm;
      if (t0 <= p.tStatic_Nm) { const r = this.tnet(0, vdc, veff, sh); return { omegaBar: 0, omega1: 0, idc: r.idc, te: r.te, tm: r.tm, tf: 0, tfe: 0, pCuDiode: r.pCuDiode, pShort: 0, stop: false, short: sh.short, veff, lambda: 0 }; }
    }
    const s = f(w0);
    if (Math.abs(s) < 1e-14) wBar = w0;
    else {
      let lo: number, hi: number;
      if (s < 0) {
        lo = w0; let step = Math.max(0.5, 0.25 * w0); hi = w0 + step;
        for (let k = 0; k < 30 && f(hi) < 0; k++) { lo = hi; step *= 2; hi += step; }
      } else {
        hi = w0; let step = Math.max(0.5, 0.25 * w0); lo = Math.max(0, w0 - step);
        for (let k = 0; k < 30 && f(lo) > 0 && lo > 0; k++) { hi = lo; step *= 2; lo = Math.max(0, lo - step); }
        if (lo === 0 && f(0) > 0) { stop = true; }
      }
      if (!stop) {
        // Illinois (regula falsi) on [lo, hi], f(lo) <= 0 <= f(hi)
        let flo = f(lo), fhi = f(hi), side = 0;
        for (let k = 0; k < 80; k++) {
          const m = hi - (fhi * (hi - lo)) / (fhi - flo || 1e-30);
          const fm = f(m);
          if (Math.abs(fm) < 1e-13 || Math.abs(hi - lo) < 1e-12) { lo = hi = m; break; }
          if (fm > 0) { hi = m; fhi = fm; if (side === -1) flo *= 0.5; side = -1; }
          else { lo = m; flo = fm; if (side === 1) fhi *= 0.5; side = 1; }
        }
        wBar = 0.5 * (lo + hi);
      }
    }
    if (stop) wBar = 0;
    const r = this.tnet(wBar, vdc, veff, sh);
    const omega1 = 2 * wBar - w0;
    if (omega1 < -1e-9) stop = true;
    return { omegaBar: wBar, omega1: Math.max(0, omega1), idc: r.idc, te: r.te, tm: r.tm, tf: r.tf, tfe: r.tfe, pCuDiode: r.pCuDiode, pShort: r.pShort, stop, short: sh.short, veff, lambda: r.lambda };
  }
  stamp(sys: System, sol: Solution, dt: number): void {
    const n = this.nodes[0];
    const v = vd(sol, n, 0);
    const e0 = this.evalAt(v, dt);
    const i0 = e0.idc;
    const g = this.dIdcDv(v, dt, e0);
    sys.gm(0, n, n, 0, g);
    sys.cur(0, n, i0 - g * v);
  }
  /**
   * d(idc)/d(vdc) of the implicit-midpoint solution, by the implicit-function theorem on f(w, v) = 2 J (w - w0)/dt - Tnet(w, v) = 0:
   * didc/dv = idc_v + idc_w * dw/dv, dw/dv = Tnet_v / (2 J/dt - Tnet_w). Central differences of the algebraic torque map only
   * (no root solves). Falls back to differencing the full solve where the denominator is not safely positive.
   */
  private dIdcDv(v: number, dt: number, e0: Eval): number {
    const sh = this.isShort();
    if (sh.short || !this.s2Closed) return 0;
    const wBar = e0.omegaBar;
    if (wBar <= 0) return 0; // stuck or stopping: idc = 0 at w = 0
    const hv = 1e-3, hw = 1e-4 * Math.max(1, wBar);
    const T = (w: number, vv: number) => this.tnet(w, vv, e0.veff, sh);
    const a = T(wBar, v + hv), b = T(wBar, v - hv), c = T(wBar + hw, v), d = T(Math.max(0, wBar - hw), v);
    const wlo = Math.max(0, wBar - hw);
    const idcV = (a.idc - b.idc) / (2 * hv), tnV = (a.tn - b.tn) / (2 * hv);
    const idcW = (c.idc - d.idc) / (wBar + hw - wlo), tnW = (c.tn - d.tn) / (wBar + hw - wlo);
    const den = (2 * this.p.J_kgm2) / dt - tnW;
    if (!(den > 1e-9)) {
      const h = 1e-3;
      return (this.evalAt(v + h, dt).idc - this.evalAt(v - h, dt).idc) / (2 * h);
    }
    return idcV + idcW * (tnV / den);
  }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], 0);
    const e = this.evalAt(v, dt);
    const w = e.omegaBar;
    const ke = 0.5 * this.p.J_kgm2 * (e.omega1 ** 2 - this.omega ** 2);
    return { ...zeroLedger(), eIn_J: -v * e.idc * dt, sourced_J: e.tm * w * dt, loss_J: (e.tf * w + e.tfe * w + e.pCuDiode + e.pShort) * dt, dStored_J: ke };
  }
  advance(dt: number, sol: Solution): void {
    const p = this.p;
    const v = vd(sol, this.nodes[0], 0);
    const e = this.evalAt(v, dt);
    this.lastIdc = e.idc;
    if (e.stop) { this.stopPending = true; return; }
    this.omega = e.omega1;
    if (this.stuck && e.omega1 > 0) this.stuck = false;
    const target = p.furlMax_rad / (1 + Math.exp(-(this.v_ms - p.furlStart_ms) / p.furlWidth_ms));
    this.psi = target + (this.psi - target) * Math.exp(-dt / p.furlTau_s);
  }
  pending(): boolean { return this.stopPending; }
  commit(): CircuitEvent[] {
    this.stopPending = false; this.omega = 0; this.stuck = true;
    return [{ t_s: 0, component: this.id, kind: 'stopped', detail: 'rotor at rest (static friction holds)' }];
  }
  snapshot(): unknown { return { w: this.omega, psi: this.psi, st: this.stuck, sp: this.stopPending }; }
  restore(s: unknown): void { const o = s as { w: number; psi: number; st: boolean; sp: boolean }; this.omega = o.w; this.psi = o.psi; this.stuck = o.st; this.stopPending = o.sp; }
  setS2(closed: boolean): CircuitEvent[] { if (closed === this.s2Closed) return []; this.s2Closed = closed; return [{ t_s: 0, component: 'S2', kind: closed ? 'closed' : 'opened', detail: closed ? '' : 'turbine unloaded: open-circuit overspeed hazard' }]; }
  setSwB(brake: boolean): CircuitEvent[] { if (brake === this.swBBrake) return []; this.swBBrake = brake; return [{ t_s: 0, component: 'SW-B', kind: brake ? 'brake-on' : 'brake-off' }]; }
  /** Open-circuit rectified average voltage at the present speed (what CC2 would see if nothing loaded it), V. */
  vocRect_V(): number { return ((3 * Math.sqrt(3)) / Math.PI) * (this.p.poles / 2) * this.omega * this.p.lambdaF_Wb - 2 * this.p.vf_V; }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], 0);
    const e = this.evalAt(v, 1);
    const wE = (this.p.poles / 2) * this.omega;
    const iph = e.idc * Math.sqrt(2 / 3);
    const sh = this.isShort();
    return {
      vHub_ms: this.v_ms, vEff_ms: e.veff, rpm: (this.omega * 60) / (2 * Math.PI), omega_rads: this.omega, tsr: e.veff > 0.1 ? (this.omega * this.p.rotorR_m) / e.veff : 0,
      cpEff: cpOfLambda(this.p.aero, e.veff > 0.1 ? (this.omega * this.p.rotorR_m) / e.veff : 0),
      torqueAero_Nm: e.tm, torqueElec_Nm: e.te, fE_Hz: wE / (2 * Math.PI), ePhRms_V: (wE * this.p.lambdaF_Wb) / Math.SQRT2, iPhRms_A: iph,
      pMech_W: e.tm * this.omega, pElecAc_W: e.te * this.omega, pRect_W: v * e.idc, vdc_V: v, idc_A: e.idc, vocRect_V: this.vocRect_V(),
      furl_deg: (this.psi * 180) / Math.PI, braked: sh.short ? 1 : 0, stuck: this.stuck ? 1 : 0, s2Closed: this.s2Closed ? 1 : 0,
    };
  }
}
