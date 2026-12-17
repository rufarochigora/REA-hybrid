/**
 * Phase 5 stimulus layer: 1 s irradiance, wind and ambient-temperature series for the detailed engine.
 *
 * Everything here is a MODEL with ASSUMED statistics (no site measurements). What is kept from v1 on purpose:
 *  - the clear-sky plane-of-array model (solar.ts),
 *  - the daily clearness factor (Beta, scaled so the mean daily energy matches the scenario PSH),
 *  - the hourly Weibull wind means with AR(1) copula and diurnal factor (weather.ts),
 * so that daily energy totals stay comparable to the v1 engine. What is added:
 *  - irradiance: a Markov regime chain (clear / broken / overcast) whose odds follow the day's clearness, a two-state
 *    cloud-shadow process inside "broken" with smoothstep edge ramps (8-40 s) and cloud-edge enhancement overshoot,
 *    then a per-day rescale so that the day's energy equals the v1 target (the PSH calibration is preserved);
 *  - wind: 1 s turbulence as an Ornstein-Uhlenbeck process with integral time scale L/U (L from the Kaimal length scale at hub
 *    height) and sigma = TI*U, plus IEC-EOG-shaped gust events (Poisson). OU has a -2 high-frequency spectral slope against
 *    -5/3 for von Karman/Kaimal: it is the standard first-order (Dryden-type) approximation, and the difference is ASSUMED
 *    negligible for a rotor that low-passes at about 5 s;
 *  - ambient: diurnal cosine + seasonal term + day-to-day AR(1) anomaly + optional cold-night offset.
 * Measured series (scenario.measured) replace the synthetic ones and are linearly interpolated.
 * Independent PRNG streams (11 cloud, 12 turbulence, 13 gust, 14 temperature) keep each process reproducible on its own.
 */
import { Rng } from '../prng';
import { clearSkyPoa } from '../solar';
import { airDensity } from '../params';
import { generateWeather, type Weather } from '../weather';
import type { SimParams } from '../types';

const DAY = 86400;
const smooth = (u: number): number => { const x = Math.min(1, Math.max(0, u)); return x * x * (3 - 2 * x); };
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

export const REGIME = { clear: 0, broken: 1, overcast: 2 } as const;

/** Provenance of every default (brief Section 4.3): all `assumed`. */
export const STIMULUS_DEFAULTS = {
  turbulenceIntensity: 0.2,       // IEC 61400-1 class C order of magnitude, rough terrain at 6 m (assumed)
  gustRatePerH: 0.3,              // assumed
  seasonalAmpC: 3.5,              // assumed for 1,400 m, 19.5 S
  coldNightOffsetC: 0,
  shearAlpha: 0.2,                // assumed (open terrain)
  regimeMeanDwellMin: { clear: 100, broken: 70, overcast: 120 }, // assumed
  shadowMeanS: 150, edgeRampS: [8, 40] as [number, number], enhancement: [0.05, 0.25] as [number, number], // assumed
};

export interface StimSample { g: number; gClear: number; ta: number; v: number; rho: number; regime: number }
export interface StimWindow extends StimSample { gMin: number; gMax: number; vMin: number; vMax: number }

interface DayBlock {
  g: Float32Array; v: Float32Array; regime: Uint8Array; gClear60: Float32Array;
  kappa: number; calibRatio: number; pshTarget_h: number; psh_h: number;
}

/** Cloud process: regime chain plus (in "broken") shadow on/off with edge ramps and enhancement. Advances one second per call. */
class CloudProcess {
  regime = 0; private left = 0;
  private sunny = true; private segLeft = 0; private depth = 0.3;
  private from = 1; private to = 1; private rampLen = 1; private rampAge = 1; private enh = 0; private ar = 0;
  private level = 1;
  private started = false;
  constructor(private rng: Rng) {}
  private exp(mean: number): number { return -mean * Math.log(1 - this.rng.next() * 0.999999); }
  private raw(k: number): [number, number, number] {
    const wc = Math.pow(clamp((k - 0.5) / 0.4, 0, 1), 0.8);
    const wo = clamp((0.45 - k) / 0.35, 0, 1);
    const wb = Math.max(0.15, 1 - wc - wo);
    const s = wc + wb + wo;
    return [wc / s, wb / s, wo / s];
  }
  /**
   * Regime odds for a day of clearness k. The odds are shifted (bisection on an effective clearness) so that the expected
   * clear-sky index of the regime mix equals k: the per-day energy rescale then stays close to 1 and "clear" stays clear.
   */
  private weights(k: number): [number, number, number] {
    const mb = k + (1 - k) * 0.31, mo = 0.12 + 0.2 * clamp(k, 0, 1);
    const e = (kk: number): number => { const w = this.raw(kk); return w[0] + w[1] * mb + w[2] * mo; };
    let lo = 0, hi = 1.05;
    if (e(lo) >= k) return this.raw(lo);
    if (e(hi) <= k) return this.raw(hi);
    for (let i = 0; i < 30; i++) { const m = 0.5 * (lo + hi); if (e(m) < k) lo = m; else hi = m; }
    return this.raw(0.5 * (lo + hi));
  }
  private pickRegime(k: number): number {
    const w = this.weights(k);
    const u = this.rng.next();
    return u < w[0] ? 0 : u < w[0] + w[1] ? 1 : 2;
  }
  private regimeLevel(k: number): number { return this.regime === 0 ? 1 : this.regime === 2 ? 0.12 + 0.2 * clamp(k, 0, 1) : this.sunny ? 1 : this.depth; }
  private startRamp(to: number, len: number): void { this.from = this.level; this.to = to; this.rampLen = Math.max(1, len); this.rampAge = 0; }
  private newRegime(k: number, midnight: boolean): void {
    const prev = this.regime;
    this.regime = this.pickRegime(k);
    const d = STIMULUS_DEFAULTS.regimeMeanDwellMin;
    this.left = Math.max(600, this.exp(60 * (this.regime === 0 ? d.clear : this.regime === 1 ? d.broken : d.overcast)));
    if (this.regime === 1) { this.sunny = this.rng.next() < k; this.segLeft = this.exp(this.sunny ? 240 : STIMULUS_DEFAULTS.shadowMeanS); this.depth = this.rng.uniform(0.12, 0.5); }
    if (!this.started || midnight) { this.level = this.regimeLevel(k); this.from = this.to = this.level; this.rampAge = this.rampLen = 1; this.started = true; }
    else if (prev !== this.regime) this.startRamp(this.regimeLevel(k), this.rng.uniform(60, 240)); // front passage
  }
  /** One second. kappa = the day's clearness factor (0..1.05). */
  step(k: number, newDay: boolean): number {
    if (newDay || this.left <= 0) this.newRegime(k, newDay);
    this.left -= 1;
    if (this.regime === 1) {
      this.segLeft -= 1;
      if (this.segLeft <= 0) {
        const [r0, r1] = STIMULUS_DEFAULTS.edgeRampS;
        if (this.sunny) { this.sunny = false; this.depth = this.rng.uniform(0.12, 0.5); this.segLeft = this.exp(STIMULUS_DEFAULTS.shadowMeanS); }
        else {
          this.sunny = true; this.enh = this.rng.uniform(...STIMULUS_DEFAULTS.enhancement);
          const ratio = clamp(Math.max(k, 0.05) / Math.max(1 - k, 0.05), 0.3, 4);
          this.segLeft = this.exp(STIMULUS_DEFAULTS.shadowMeanS * ratio);
        }
        this.startRamp(this.regimeLevel(k), this.rng.uniform(r0, r1));
      }
    }
    if (this.rampAge < this.rampLen) { this.rampAge += 1; this.level = this.from + (this.to - this.from) * smooth(this.rampAge / this.rampLen); }
    else this.level = this.to;
    const sig = this.regime === 0 ? 0.008 : this.regime === 1 ? 0.03 : 0.1;
    const a = Math.exp(-1 / 30);
    this.ar = a * this.ar + sig * Math.sqrt(1 - a * a) * this.rng.normal();
    this.enh *= Math.exp(-1 / 25);
    return clamp((this.level + (this.level > 0.7 ? this.enh : 0)) * (1 + this.ar), 0.02, 1.3);
  }
}

export class Stimulus {
  readonly weather: Weather;
  readonly turbulenceIntensity: number;
  readonly source: { irradiance: 'synthetic' | 'measured'; wind: 'synthetic' | 'measured' };
  private blocks = new Map<number, DayBlock>();
  private nextDay = 0;
  private cloud: CloudProcess;
  private turbRng: Rng; private gustRng: Rng; private tempRng: Rng;
  private ou = 0;
  private gusts: { n0: number; amp: number }[] = [];
  private anomaly: number[] = [];
  private kappa: number[] = [];
  private lastDay = -1;
  private readonly hubM: number; private readonly anemM: number; private readonly shearAlpha: number;
  private readonly lat: number; private readonly alt: number; private readonly tilt: number; private readonly alb: number;
  private readonly gustRate: number; private readonly seasAmp: number; private readonly coldOff: number;
  private readonly rho0: number;

  constructor(readonly p: SimParams) {
    const s = p.scenario, d = p.design;
    const st = s.stimulus ?? {};
    this.weather = generateWeather(p);
    this.cloud = new CloudProcess(Rng.stream(s.seed, 11));
    this.turbRng = Rng.stream(s.seed, 12); this.gustRng = Rng.stream(s.seed, 13); this.tempRng = Rng.stream(s.seed, 14);
    this.turbulenceIntensity = st.turbulenceIntensity ?? STIMULUS_DEFAULTS.turbulenceIntensity;
    this.gustRate = st.gustRatePerH ?? STIMULUS_DEFAULTS.gustRatePerH;
    this.seasAmp = st.seasonalAmpC ?? STIMULUS_DEFAULTS.seasonalAmpC;
    this.coldOff = st.coldNightOffsetC ?? STIMULUS_DEFAULTS.coldNightOffsetC;
    this.hubM = d.wind.hubHeightM; this.anemM = st.anemometerHeightM ?? d.wind.hubHeightM; this.shearAlpha = st.shearAlpha ?? STIMULUS_DEFAULTS.shearAlpha;
    this.lat = d.site.latitudeDeg; this.alt = d.site.altitudeM; this.tilt = d.pv.tiltDeg; this.alb = d.site.albedo;
    this.rho0 = airDensity(d.site.altitudeM);
    this.source = { irradiance: s.measured?.irradiance?.length ? 'measured' : 'synthetic', wind: s.measured?.wind?.length ? 'measured' : 'synthetic' };
    // daily anomaly AR(1) (phi 0.7, sd 1.5 K, assumed), generated for the whole run up front: it is only a few numbers
    let a = this.tempRng.normal() * 1.5;
    const nd = Math.ceil(s.days) + 3;
    for (let i = 0; i < nd; i++) { this.anomaly.push(a); a = 0.7 * a + Math.sqrt(1 - 0.49) * 1.5 * this.tempRng.normal(); }
  }

  /** Anemometer reading factor: speed at anemometer height over speed at hub height (power law). */
  get anemometerShear(): number { return Math.pow(this.anemM / this.hubM, this.shearAlpha); }

  private dayFactor(day: number): number { const f = this.weather.dayFactor; return f[Math.min(day, f.length - 1)] ?? 1; }

  private measuredAt(arr: number[], tS: number): number {
    const dtS = this.p.scenario.measured?.intervalS ?? 3600;
    const x = tS / dtS, i = Math.floor(x), f = x - i, n = arr.length;
    return arr[i % n] + (arr[(i + 1) % n] - arr[i % n]) * f;
  }

  private gen(day: number): DayBlock {
    const s = this.p.scenario;
    const doy = s.startDayOfYear + day;
    const kappa = this.dayFactor(day);
    const gC = new Float32Array(1442);
    for (let m = 0; m <= 1441; m++) gC[m] = clearSkyPoa(doy + Math.floor(m / 1440), (m % 1440) / 60, this.lat, this.alt, this.tilt, 180, this.alb);
    const g = new Float32Array(DAY + 1), v = new Float32Array(DAY + 1), reg = new Uint8Array(DAY + 1);
    const t0 = day * DAY;
    const measG = s.measured?.irradiance?.length ? s.measured.irradiance : null;
    const measV = s.measured?.wind?.length ? s.measured.wind : null;
    // ---- irradiance
    let sumClear = 0, sumRaw = 0;
    const kt = new Float32Array(DAY + 1);
    for (let i = 0; i <= DAY; i++) {
      const m = i / 60, mi = Math.floor(m), f = m - mi;
      const gc = gC[mi] + (gC[mi + 1] - gC[mi]) * f;
      if (measG) { g[i] = Math.max(0, this.measuredAt(measG, t0 + i)); continue; }
      const k = this.cloud.step(kappa, i === 0);
      kt[i] = k; reg[i] = this.cloud.regime;
      if (i < DAY) { sumClear += gc; sumRaw += gc * k; }
      g[i] = gc * k;
    }
    // per-day calibration: the day's energy equals the v1 target dayFactor * clear-sky energy
    let ratio = 1;
    if (!measG && sumRaw > 1) {
      // rescale, clip at 1.35x clear sky, and repeat: the clip removes a little energy each pass (3 passes, converges to < 0.1 %)
      const target = kappa * sumClear;
      ratio = clamp(target / sumRaw, 0.4, 2.5);
      for (let pass = 0; pass < 4; pass++) {
        let e2 = 0;
        for (let i = 0; i <= DAY; i++) {
          const m = i / 60, mi = Math.floor(m), f = m - mi;
          const gc = gC[mi] + (gC[mi + 1] - gC[mi]) * f;
          g[i] = Math.min(gc * kt[i] * ratio, 1.35 * gc);
          if (i < DAY) e2 += g[i];
        }
        if (e2 <= 1 || Math.abs(e2 / target - 1) < 1e-3) break;
        ratio = clamp(ratio * target / e2, 0.4, 3);
      }
    }
    let e = 0; for (let i = 0; i < DAY; i++) e += g[i];
    // ---- wind
    const w = this.weather.windHourly;
    const lerpH = (th: number): number => { const i = Math.floor(th), f = th - i; return w[Math.min(i, w.length - 1)] + (w[Math.min(i + 1, w.length - 1)] - w[Math.min(i, w.length - 1)]) * f; };
    const Lint = 8.1 * 0.7 * Math.min(this.hubM, 60);
    const ti = this.turbulenceIntensity;
    for (let i = 0; i <= DAY; i++) {
      if (measV) { v[i] = Math.max(0, this.measuredAt(measV, t0 + i)); continue; }
      const U = Math.max(0, lerpH((t0 + i) / 3600));
      const T = Lint / Math.max(U, 1);
      const a = Math.exp(-1 / T);
      this.ou = a * this.ou + Math.sqrt(1 - a * a) * this.turbRng.normal();
      let x = U + ti * U * this.ou;
      const n = t0 + i;
      if (U > 3 && this.gustRng.next() < this.gustRate / 3600) {
        const sig = ti * U;
        this.gusts.push({ n0: n, amp: (3.3 * sig) / (1 + (0.1 * 2 * 0.575) / (0.7 * Math.min(this.hubM, 60))) });
      }
      if (this.gusts.length) {
        const Tg = 10.5;
        for (let q = this.gusts.length - 1; q >= 0; q--) {
          const tt = n - this.gusts[q].n0;
          if (tt > Tg) { this.gusts.splice(q, 1); continue; }
          x += -0.37 * this.gusts[q].amp * Math.sin((3 * Math.PI * tt) / Tg) * (1 - Math.cos((2 * Math.PI * tt) / Tg)); // IEC 61400-1 EOG shape
        }
      }
      v[i] = Math.max(0, x);
    }
    return { g, v, regime: reg, gClear60: gC, kappa, calibRatio: ratio, pshTarget_h: (kappa * sumClear) / 3.6e6, psh_h: e / 3.6e6 };
  }

  /** Small per-day summary kept after the 1 s block is released. */
  private stats: { psh_h: number; pshTarget_h: number; calibRatio: number; kappa: number }[] = [];

  private block(day: number): DayBlock {
    if (day < this.lastDay - 1 && !this.blocks.has(day)) throw new Error(`stimulus: day ${day} already released (time must not run backwards)`);
    while (this.nextDay <= day) {
      this.blocks.set(this.nextDay, this.gen(this.nextDay));
      this.kappa[this.nextDay] = this.blocks.get(this.nextDay)!.kappa;
      const g = this.blocks.get(this.nextDay)!;
      this.stats[this.nextDay] = { psh_h: g.psh_h, pshTarget_h: g.pshTarget_h, calibRatio: g.calibRatio, kappa: g.kappa };
      this.nextDay++;
    }
    if (day > this.lastDay) { this.lastDay = day; for (const k of this.blocks.keys()) if (k < day - 1) this.blocks.delete(k); }
    return this.blocks.get(day)!;
  }

  /** Per-day generation diagnostics (target and realised POA energy in kWh/m2 = PSH, calibration ratio). */
  dayStats(day: number): { psh_h: number; pshTarget_h: number; calibRatio: number; kappa: number } { if (!this.stats[day]) this.block(day); return this.stats[day]!; }

  private gAtN(n: number): number { const d = Math.floor(n / DAY); return this.block(d).g[n - d * DAY]; }
  private vAtN(n: number): number { const d = Math.floor(n / DAY); return this.block(d).v[n - d * DAY]; }

  /** Ambient temperature, C. */
  taAt(tS: number): number {
    const s = this.p.scenario;
    const day = Math.floor(tS / DAY), hod = (tS - day * DAY) / 3600;
    const doy = s.startDayOfYear + day + hod / 24;
    const seas = this.seasAmp * Math.cos((2 * Math.PI * (doy - 15)) / 365);
    // day-to-day anomaly, linearly interpolated between local noons so there is no step at midnight
    const x = tS / DAY - 0.5, i = Math.max(0, Math.floor(x)), f = Math.max(0, x - i);
    const an = this.anomaly[Math.min(i, this.anomaly.length - 1)] * (1 - f) + this.anomaly[Math.min(i + 1, this.anomaly.length - 1)] * f;
    const kd = clamp(this.dayFactor(day), 0, 1);
    const swing = s.ambientSwingC * (0.75 + 0.25 * kd); // clear days swing more (assumed)
    const night = smooth((hod < 12 ? 6 - hod : hod - 18) / 3 + 0.5); // 1 from 21:00 to 03:00, 0 by 09:00 / 15:00 (assumed shape)
    return s.ambientMeanC + seas + an + swing * Math.cos((2 * Math.PI * (hod - 15)) / 24) - this.coldOff * night;
  }

  /** Air density, kg/m3: standard-temperature value at the site altitude, corrected for the actual temperature. */
  rhoAt(taC: number): number { return this.rho0 * (288.15 / (273.15 + taC)); }

  /** Point sample (linear interpolation between 1 s samples). */
  sample(tS: number, out: StimSample): StimSample {
    const n = Math.floor(tS), f = tS - n;
    const g0 = this.gAtN(n), g1 = f > 0 ? this.gAtN(n + 1) : g0;
    const v0 = this.vAtN(n), v1 = f > 0 ? this.vAtN(n + 1) : v0;
    out.g = g0 + (g1 - g0) * f; out.v = v0 + (v1 - v0) * f;
    out.ta = this.taAt(tS); out.rho = this.rhoAt(out.ta);
    const d = Math.floor(tS / DAY); const b = this.block(d);
    const m = (tS - d * DAY) / 60, mi = Math.floor(m);
    out.gClear = b.gClear60[mi] + (b.gClear60[mi + 1] - b.gClear60[mi]) * (m - mi);
    out.regime = b.regime[Math.min(n - d * DAY, DAY)];
    return out;
  }

  /**
   * Mean over [t0, t1] (trapezoid on the 1 s samples) plus min/max of the samples inside. The plant is driven with the window
   * mean, so the energy of fluctuations slower than the step is kept and only faster ones are averaged out.
   */
  window(t0: number, t1: number, out: StimWindow): StimWindow {
    const dt = t1 - t0;
    if (dt <= 1) { this.sample(0.5 * (t0 + t1), out); out.gMin = out.gMax = out.g; out.vMin = out.vMax = out.v; return out; }
    let gs = 0, vs = 0, gMin = Infinity, gMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    const pts = Math.max(2, Math.ceil(dt) + 1);
    let prevG = 0, prevV = 0, tp = t0;
    for (let k = 0; k < pts; k++) {
      const t = k === pts - 1 ? t1 : t0 + (k * dt) / (pts - 1);
      const n = Math.floor(t), f = t - n;
      const g = f > 0 ? this.gAtN(n) * (1 - f) + this.gAtN(n + 1) * f : this.gAtN(n);
      const v = f > 0 ? this.vAtN(n) * (1 - f) + this.vAtN(n + 1) * f : this.vAtN(n);
      if (k > 0) { gs += 0.5 * (g + prevG) * (t - tp); vs += 0.5 * (v + prevV) * (t - tp); }
      prevG = g; prevV = v; tp = t;
      if (g < gMin) gMin = g; if (g > gMax) gMax = g; if (v < vMin) vMin = v; if (v > vMax) vMax = v;
    }
    this.sample(0.5 * (t0 + t1), out);
    out.g = gs / dt; out.v = vs / dt; out.gMin = gMin; out.gMax = gMax; out.vMin = vMin; out.vMax = vMax;
    return out;
  }

  /**
   * Largest span (s) from t0 over which the range (max - min) of the 1 s samples of G stays <= epsG and of v stays <= epsV.
   * One forward scan that stops at the first violation. `violated` is false when the whole maxSpan is clean.
   */
  changeLimit(t0: number, maxSpan: number, epsG: number, epsV: number): { span: number; violated: boolean; what: string } {
    const n0 = Math.floor(t0), n1 = Math.ceil(t0 + maxSpan);
    let g = this.gAtN(n0), v = this.vAtN(n0);
    let gMin = g, gMax = g, vMin = v, vMax = v;
    for (let n = n0 + 1; n <= n1; n++) {
      g = this.gAtN(n); v = this.vAtN(n);
      if (g < gMin) gMin = g; if (g > gMax) gMax = g; if (v < vMin) vMin = v; if (v > vMax) vMax = v;
      if (gMax - gMin > epsG) return { span: Math.max(0, n - 1 - t0), violated: true, what: 'irradiance-change' };
      if (vMax - vMin > epsV) return { span: Math.max(0, n - 1 - t0), violated: true, what: 'wind-change' };
    }
    return { span: maxSpan, violated: false, what: 'free' };
  }
}
