import { Component } from './base';
import type { System } from '../solver/system';
import { vd } from '../solver/system';
import type { LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';

const K_EV = 8.617333e-5; // Boltzmann constant, eV/K
const VT_REF = 0.0256926; // kT/q at 298.15 K, V
export const T_REF_K = 298.15;

export interface PvDatasheet {
  ns: number; isc_A: number; voc_V: number; imp_A: number; vmp_V: number;
  alphaIsc_perK: number; // relative, e.g. 0.0005 /K
  alphaVoc_perK: number; // relative, e.g. -0.0032 /K
  gammaPmax_perK: number; // relative, e.g. -0.0040 /K (used for validation, not fitted)
  noct_C: number;
}
export const defaultPvDatasheet = (): PvDatasheet => ({
  ns: 36, isc_A: 6, voc_V: 22.5, imp_A: 5.4, vmp_V: 18.5, alphaIsc_perK: 0.0005, alphaVoc_perK: -0.0034, gammaPmax_perK: -0.0040, noct_C: 45,
});

/** Five reference parameters (De Soto et al. 2006 form) for the whole module. */
export interface PvParams {
  ns: number; iphRef_A: number; i0Ref_A: number; rs_ohm: number; rshRef_ohm: number; aRef_V: number; n: number;
  muIsc_AperK: number; egRef_eV: number; bypassVf_V: number;
}

function refSolve(ds: PvDatasheet, a: number): { iph: number; i0: number; rs: number; rsh: number } | null {
  const { isc_A: isc, voc_V: voc, imp_A: imp, vmp_V: vmp } = ds;
  const lin = (rs: number, rsh: number) => {
    const e1 = Math.expm1((isc * rs) / a), e2 = Math.expm1(voc / a);
    const i0 = (isc + (isc * rs - voc) / rsh) / (e2 - e1);
    const iph = voc / rsh + i0 * e2;
    return { iph, i0 };
  };
  const res = (rs: number, rsh: number): [number, number] => {
    const { iph, i0 } = lin(rs, rsh);
    const u = vmp + imp * rs;
    const e = Math.exp(u / a);
    const r3 = iph - i0 * (e - 1) - u / rsh - imp;
    const X = (i0 * e) / a + 1 / rsh;
    const r4 = imp / vmp - X / (1 + X * rs);
    return [r3, r4];
  };
  let rs = 0.3, rsh = 300;
  for (let it = 0; it < 100; it++) {
    const f = res(rs, rsh);
    const h1 = 1e-6 * Math.max(rs, 1e-3), h2 = 1e-6 * rsh;
    const fa = res(rs + h1, rsh), fb = res(rs, rsh + h2);
    const J = [[(fa[0] - f[0]) / h1, (fb[0] - f[0]) / h2], [(fa[1] - f[1]) / h1, (fb[1] - f[1]) / h2]];
    const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
    if (!Number.isFinite(det) || Math.abs(det) < 1e-30) return null;
    let d1 = -(f[0] * J[1][1] - f[1] * J[0][1]) / det;
    let d2 = -(J[0][0] * f[1] - J[1][0] * f[0]) / det;
    const s = Math.min(1, 0.5 * rs / Math.abs(d1 || 1e-12), 0.5 * rsh / Math.abs(d2 || 1e-12));
    d1 *= s; d2 *= s;
    rs += d1; rsh += d2;
    if (rs <= 0 || rsh <= 0) return null;
    if (Math.abs(d1) < 1e-13 && Math.abs(d2) < 1e-9) break;
  }
  const { iph, i0 } = lin(rs, rsh);
  const [r3, r4] = res(rs, rsh);
  if (!(Math.abs(r3) < 1e-9 && Math.abs(r4) < 1e-9) || !(i0 > 0)) return null;
  return { iph, i0, rs, rsh };
}

/** Module-level open-circuit voltage at (G, Tc) for a parameter set, solved on the whole-module equation. */
export function pvVocAt(p: PvParams, G: number, Tc_K: number): number {
  const f = (v: number) => pvModuleCurrent(p, v, G, Tc_K);
  let lo = 0, hi = 2 * p.ns;
  for (let k = 0; k < 80; k++) { const m = 0.5 * (lo + hi); if (f(m) > 0) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}

/** Extract the five parameters from datasheet points: Isc, Voc, Imp, Vmp, alphaVoc (fitted through the ideality factor n). */
export function extractPvParams(ds: PvDatasheet, egRef_eV = 1.121): PvParams {
  const dT = 10;
  const build = (n: number): PvParams | null => {
    const a = n * ds.ns * VT_REF;
    const r = refSolve(ds, a);
    if (!r) return null;
    return { ns: ds.ns, iphRef_A: r.iph, i0Ref_A: r.i0, rs_ohm: r.rs, rshRef_ohm: r.rsh, aRef_V: a, n, muIsc_AperK: ds.alphaIsc_perK * ds.isc_A, egRef_eV, bypassVf_V: 0.45 };
  };
  const alphaModel = (n: number): number => {
    const p = build(n);
    if (!p) return NaN;
    const v0 = pvVocAt(p, 1000, T_REF_K), v1 = pvVocAt(p, 1000, T_REF_K + dT);
    return (v1 - v0) / dT / ds.voc_V;
  };
  let n0 = 1.0, n1 = 1.3;
  let f0 = alphaModel(n0) - ds.alphaVoc_perK, f1 = alphaModel(n1) - ds.alphaVoc_perK;
  for (let k = 0; k < 60 && Math.abs(f1) > 1e-9; k++) {
    if (!Number.isFinite(f0) || !Number.isFinite(f1) || f1 === f0) break;
    const n2 = Math.min(2.5, Math.max(0.6, n1 - (f1 * (n1 - n0)) / (f1 - f0)));
    n0 = n1; f0 = f1; n1 = n2; f1 = alphaModel(n1) - ds.alphaVoc_perK;
  }
  const out = build(n1);
  if (!out) throw new Error('PV parameter extraction failed');
  return out;
}

/** Cell/module temperature-adjusted parameters. */
function atCond(p: PvParams, G: number, T: number) {
  const g = Math.max(G, 0) / 1000;
  const eg = p.egRef_eV * (1 - 0.0002677 * (T - T_REF_K));
  const i0 = p.i0Ref_A * Math.pow(T / T_REF_K, 3) * Math.exp((p.egRef_eV / T_REF_K - eg / T) / K_EV);
  return { a: (p.aRef_V * T) / T_REF_K, iph: g * (p.iphRef_A + p.muIsc_AperK * (T - T_REF_K)), i0, rsh: p.rshRef_ohm / Math.max(g, 1e-3), rs: p.rs_ohm };
}

/** Single-substring (fraction f of the module) terminal voltage at current I (explicit in I through the internal node). */
function subU(iph: number, i0: number, a: number, rsh: number, I: number): { u: number; fp: number } {
  // solve g(u) = iph - I - i0*(exp(u/a)-1) - u/rsh = 0, monotone decreasing in u
  let u = a * Math.log(Math.max(iph - I, 1e-12) / i0 + 1);
  if (!Number.isFinite(u)) u = 0;
  for (let k = 0; k < 60; k++) {
    const e = Math.exp(Math.min(u / a, 80));
    const g = iph - I - i0 * (e - 1) - u / rsh;
    const fp = (i0 * e) / a + 1 / rsh;
    let du = g / fp;
    if (Math.abs(du) > 2 * a) du = Math.sign(du) * 2 * a;
    u += du;
    if (Math.abs(du) < 1e-12) break;
  }
  const e = Math.exp(Math.min(u / a, 80));
  return { u, fp: (i0 * e) / a + 1 / rsh };
}

/** Module current (A) at voltage V with uniform irradiance (no shading); convenience wrapper. */
export function pvModuleCurrent(p: PvParams, V: number, G: number, T: number): number {
  return pvArrayCurrent(p, V, [G, G], T).i;
}

/**
 * Two substrings (each ns/2 cells) in series, each with a bypass diode. Returns current at module voltage V and which
 * substrings are bypassed. G is per substring (W/m2), allowing partial shading.
 */
export function pvArrayCurrent(p: PvParams, V: number, Gs: number[], T: number, soiling = 1, iGuess?: number): { i: number; bypassed: boolean[]; dVdI: number } {
  const m = Gs.length;
  const sub = Gs.map((G) => {
    const c = atCond(p, G * soiling, T);
    return { iph: c.iph, i0: c.i0, a: c.a / m, rsh: c.rsh / m, rs: c.rs / m };
  });
  const vOfI = (I: number) => {
    let v = 0, d = 0;
    const byp: boolean[] = [];
    for (const s of sub) {
      const { u, fp } = subU(s.iph, s.i0, s.a, s.rsh, I);
      const vs = u - I * s.rs;
      if (vs < -p.bypassVf_V) { v += -p.bypassVf_V; byp.push(true); } else { v += vs; d += -1 / fp - s.rs; byp.push(false); }
    }
    return { v, d, byp };
  };
  let lo = -2, hi = sub.reduce((a, s) => Math.max(a, s.iph), 0) * 1.05 + 1e-6;
  // far above Voc the cell conducts forward: widen the bracket until v(lo) >= V (the former fixed -2 A floor returned a wrong, flat I(V) there and stalled Newton)
  for (let k = 0; k < 8 && vOfI(lo).v < V; k++) lo *= 4;
  // bracket: v(I) decreasing in I
  let I = Math.min(hi, Math.max(lo, iGuess !== undefined && Number.isFinite(iGuess) ? iGuess : 0.5 * (hi + lo)));
  for (let k = 0; k < 80; k++) {
    const r = vOfI(I);
    const f = r.v - V;
    if (Math.abs(f) < 1e-11) break;
    if (f > 0) lo = I; else hi = I;
    let nI = r.d < -1e-6 ? I - f / r.d : NaN;
    if (!Number.isFinite(nI) || nI <= lo || nI >= hi) nI = 0.5 * (lo + hi);
    I = nI;
  }
  const r = vOfI(I);
  return { i: I, bypassed: r.byp, dVdI: Math.min(r.d, -1e-3) };
}

export interface MppResult { v_V: number; i_A: number; p_W: number; localMaxima: number }
/** True maximum power point by dense scan + golden-section refinement. */
export function pvMpp(p: PvParams, Gs: number[], T: number): MppResult {
  const voc = pvVocAt(p, Math.max(...Gs, 1), T);
  const N = 120;
  const P = (v: number) => v * pvArrayCurrent(p, v, Gs, T).i;
  const vs: number[] = [], ps: number[] = [];
  for (let k = 0; k <= N; k++) { const v = (voc * k) / N; vs.push(v); ps.push(P(v)); }
  let best = 0, maxima = 0;
  for (let k = 1; k < N; k++) { if (ps[k] > ps[k - 1] && ps[k] >= ps[k + 1] && ps[k] > 0.02 * Math.max(...ps)) maxima++; if (ps[k] > ps[best]) best = k; }
  let a = vs[Math.max(0, best - 1)], b = vs[Math.min(N, best + 1)];
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = b - gr * (b - a), d = a + gr * (b - a);
  for (let k = 0; k < 60; k++) { if (P(c) > P(d)) b = d; else a = c; c = b - gr * (b - a); d = a + gr * (b - a); }
  const v = 0.5 * (a + b);
  return { v_V: v, i_A: pvArrayCurrent(p, v, Gs, T).i, p_W: P(v), localMaxima: Math.max(1, maxima) };
}

export interface PvArrayOptions { noct_C?: number; tauThermal_s?: number; soiling?: number; shade?: number[] }

/** PV module as a nonlinear current source between nodes (minus, plus). Cell temperature follows NOCT with a thermal lag. */
export class PvArray extends Component {
  g_Wm2 = 1000; // plane-of-array irradiance
  ta_C = 25;
  /** Per-substring shading, fraction of irradiance lost 0..1. */
  shade: number[] = [0, 0];
  soiling = 1;
  tc_C = 25;
  private lastBypass: boolean[] = [false, false];
  constructor(id: string, plus: number, minus: number, readonly p: PvParams, readonly noct_C = 45, readonly tau_s = 240) {
    super(id, [plus, minus], 0, true);
  }
  private gs(): number[] { return this.shade.map((s) => this.g_Wm2 * (1 - s)); }
  private tK(): number { return this.tc_C + 273.15; }
  private cacheKey = [NaN, NaN, NaN, NaN, NaN, NaN]; private cacheVal = { i: 0, di: 0 }; private lastI = NaN;
  private iv(v: number): { i: number; di: number } {
    const k = this.cacheKey;
    if (k[0] === v && k[1] === this.g_Wm2 && k[2] === this.tc_C && k[3] === this.soiling && k[4] === this.shade[0] && k[5] === this.shade[1]) return this.cacheVal;
    const r = pvArrayCurrent(this.p, v, this.gs(), this.tK(), this.soiling, this.lastI);
    this.lastBypass = r.bypassed; this.lastI = r.i;
    k[0] = v; k[1] = this.g_Wm2; k[2] = this.tc_C; k[3] = this.soiling; k[4] = this.shade[0]; k[5] = this.shade[1];
    this.cacheVal = { i: r.i, di: 1 / r.dVdI };
    return this.cacheVal;
  }
  stamp(sys: System, sol: Solution): void {
    const [plus, minus] = this.nodes;
    const v = vd(sol, plus, minus);
    const { i, di } = this.iv(v);
    // current i flows minus -> plus inside the source
    sys.gm(minus, plus, plus, minus, di);
    sys.cur(minus, plus, i - di * v);
  }
  advance(dt: number): void {
    const target = this.ta_C + ((this.noct_C - 20) / 800) * this.g_Wm2;
    this.tc_C += (target - this.tc_C) * (1 - Math.exp(-dt / this.tau_s));
  }
  snapshot(): unknown { return this.tc_C; }
  restore(s: unknown): void { this.tc_C = s as number; }
  ledger(dt: number, sol: Solution): LedgerEntry {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const e = v * this.iv(v).i * dt;
    return { ...zeroLedger(), eIn_J: -e, sourced_J: e };
  }
  mpp(): MppResult { return pvMpp(this.p, this.gs().map((g) => g * this.soiling), this.tK()); }
  readings(sol: Solution): Record<string, number> {
    const v = vd(sol, this.nodes[0], this.nodes[1]);
    const r = this.iv(v);
    const m = this.mpp();
    const voc = pvVocAt(this.p, this.g_Wm2, this.tK());
    const isc = pvArrayCurrent(this.p, 0, this.gs(), this.tK(), this.soiling).i;
    return {
      v_V: v, i_A: r.i, p_W: v * r.i, g_Wm2: this.g_Wm2, tc_C: this.tc_C, voc_V: voc, isc_A: isc,
      vmpTrue_V: m.v_V, impTrue_A: m.i_A, pmpTrue_W: m.p_W, localMaxima: m.localMaxima,
      fillFactor: voc * isc > 0 ? m.p_W / (voc * isc) : 0, bypass1: this.lastBypass[0] ? 1 : 0, bypass2: this.lastBypass[1] ? 1 : 0,
    };
  }
}
