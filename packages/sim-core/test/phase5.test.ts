import { describe, expect, it } from 'vitest';
import { defaultDesign, defaultParams } from '../src/params';
import { buildLoadPlant, DetailedRun, Stimulus, handleWorkerMessage, type StimSample, type StimWindow, type WorkerResponse } from '../src/detailed';

const mk = (days: number, seed?: number) => { const p = defaultParams(); p.scenario.days = days; if (seed !== undefined) p.scenario.seed = seed; return p; };
const blank = (): StimSample => ({ g: 0, gClear: 0, ta: 0, v: 0, rho: 0, regime: 0 });

describe('stimulus', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const a = new Stimulus(mk(2, 7)), b = new Stimulus(mk(2, 7)), c = new Stimulus(mk(2, 8));
    const x = blank(), y = blank(), z = blank();
    let diff = 0;
    for (let t = 0; t < 86400; t += 997) { a.sample(t, x); b.sample(t, y); c.sample(t, z); expect(x.g).toBe(y.g); expect(x.v).toBe(y.v); expect(x.ta).toBe(y.ta); diff += Math.abs(x.v - z.v); }
    expect(diff).toBeGreaterThan(1);
  });
  it('keeps the v1 PSH calibration: realised daily POA energy within 3 % of the target on 5 days', () => {
    const s = new Stimulus(mk(5, 3));
    for (let d = 0; d < 5; d++) { const st = s.dayStats(d); expect(Math.abs(st.psh_h / st.pshTarget_h - 1)).toBeLessThan(0.03); expect(st.calibRatio).toBeGreaterThan(0.6); expect(st.calibRatio).toBeLessThan(2); }
  });
  it('never exceeds 1.35x clear sky, is zero at night, and has cloud edges that are ramps (<= 250 W/m2/s)', () => {
    const s = new Stimulus(mk(1, 5)); const o = blank();
    let prev = 0, maxSlew = 0;
    for (let t = 0; t <= 86400; t++) { s.sample(t, o); expect(o.g).toBeLessThanOrEqual(1.35 * o.gClear + 1e-3); if (t > 0) maxSlew = Math.max(maxSlew, Math.abs(o.g - prev)); prev = o.g; if (o.gClear === 0) expect(o.g).toBe(0); }
    expect(maxSlew).toBeLessThan(250);
  });
  it('wind: hourly turbulence intensity near the configured 0.20 and non-negative speeds', () => {
    const p = mk(1, 4); const s = new Stimulus(p); const o = blank();
    const ti: number[] = [];
    for (let h = 0; h < 24; h++) { let a = 0, b = 0; for (let k = 0; k < 3600; k++) { s.sample(h * 3600 + k, o); expect(o.v).toBeGreaterThanOrEqual(0); a += o.v; b += o.v * o.v; } const m = a / 3600; if (m > 4) ti.push(Math.sqrt(Math.max(0, b / 3600 - m * m)) / m); }
    expect(ti.length).toBeGreaterThan(2);
    const mean = ti.reduce((x, y) => x + y, 0) / ti.length;
    expect(mean).toBeGreaterThan(0.1); expect(mean).toBeLessThan(0.35);
  });
  it('ambient temperature: diurnal peak in the afternoon, cold-night offset lowers nights only, density corrects for temperature', () => {
    const p = mk(1, 2); const cold = mk(1, 2); cold.scenario.stimulus = { coldNightOffsetC: 6 };
    const a = new Stimulus(p), c = new Stimulus(cold);
    expect(a.taAt(15 * 3600)).toBeGreaterThan(a.taAt(4 * 3600) + 3);
    expect(c.taAt(2 * 3600)).toBeCloseTo(a.taAt(2 * 3600) - 6, 3);
    expect(c.taAt(14 * 3600)).toBeCloseTo(a.taAt(14 * 3600), 3);
    expect(a.rhoAt(0)).toBeGreaterThan(a.rhoAt(35));
  });
  it('window mean is the mean of the 1 s samples and carries min/max', () => {
    const s = new Stimulus(mk(1, 6)); const w: StimWindow = { ...blank(), gMin: 0, gMax: 0, vMin: 0, vMax: 0 }; const o = blank();
    s.window(43200, 43230, w);
    let sg = 0, sv = 0; for (let t = 43200; t <= 43230; t++) { s.sample(t, o); sg += t === 43200 || t === 43230 ? 0.5 * o.g : o.g; sv += t === 43200 || t === 43230 ? 0.5 * o.v : o.v; }
    expect(w.g).toBeCloseTo(sg / 30, 3); expect(w.v).toBeCloseTo(sv / 30, 3);
    expect(w.gMin).toBeLessThanOrEqual(w.g); expect(w.gMax).toBeGreaterThanOrEqual(w.g);
  });
  it('measured series replace the synthetic ones and are interpolated at the stated interval', () => {
    const p = mk(1, 1); p.scenario.measured = { irradiance: [0, 600, 0], wind: [2, 6, 2], intervalS: 600 };
    const s = new Stimulus(p); const o = blank();
    expect(s.source.irradiance).toBe('measured');
    s.sample(300, o); expect(o.g).toBeCloseTo(300, 2); expect(o.v).toBeCloseTo(4, 2);
    s.sample(600, o); expect(o.g).toBeCloseTo(600, 2);
  });
});

describe('solver robustness found in Phase 5', () => {
  it('low irradiance (5-150 W/m2, cloud-edge and dawn levels): no failed steps, residual < 1e-9 A', () => {
    for (const g of [5, 20, 60, 100, 150]) {
      const pl = buildLoadPlant(defaultDesign(), { soc0: 0.8, pv: true });
      pl.setEnv({ g_Wm2: g, ta_C: 18 });
      for (let k = 0; k < 120; k++) { const r = pl.step(1); expect(r.flags).not.toContain('nonconverged'); expect(r.maxResidual_A).toBeLessThan(1e-9); }
    }
  });
  it('CV limit: PV node jumps to the knee when a cloud lifts in float mode (no failed steps)', () => {
    const pl = buildLoadPlant(defaultDesign(), { soc0: 0.995, pv: true });
    for (const g of [100, 500, 120, 700, 80, 900]) { pl.setEnv({ g_Wm2: g, ta_C: 25 }); for (let k = 0; k < 90; k++) { const r = pl.step(1); expect(r.flags).not.toContain('nonconverged'); } }
  });
});

describe('detailed run driver', () => {
  it('adaptive 12 h run: converged, closed, decimated, and within 1 % (PV) / 3 % (wind) of a fixed 1 s reference', () => {
    const ad = new DetailedRun(mk(0.5, 1), {}).run();
    const rf = new DetailedRun(mk(0.5, 1), { fixedDt_s: 1 }).run();
    for (const r of [ad, rf]) { expect(r.summary.nonconverged).toBe(0); expect(r.summary.maxResidual_A).toBeLessThan(1e-9); expect(r.summary.closureRelError).toBeLessThan(1e-6); expect(r.t_s.length).toBe(720); }
    expect(ad.summary.steps).toBeLessThan(rf.summary.steps / 1.5);
    const pv = (r: typeof ad) => r.summary.energyWh.pvDelivered, wd = (r: typeof ad) => r.summary.energyWh.windDelivered;
    expect(Math.abs(pv(ad) / pv(rf) - 1)).toBeLessThan(0.01);
    expect(Math.abs(wd(ad) - wd(rf))).toBeLessThan(Math.max(0.03 * wd(rf), 0.5));
    const n = ad.mean.soc_true.length - 1;
    expect(Math.abs(ad.mean.soc_true[n] - rf.mean.soc_true[n])).toBeLessThan(0.005);
    expect(ad.summary.limiter['output-edge'] ?? 0).toBeGreaterThan(0);
    for (const c of Object.values(ad.mean)) for (let i = 0; i < c.length; i++) expect(Number.isFinite(c[i])).toBe(true);
  }, 120000);
  it('is deterministic: same params + seed give identical series', () => {
    const a = new DetailedRun(mk(0.1, 9), {}).run(), b = new DetailedRun(mk(0.1, 9), {}).run();
    expect(Array.from(a.mean.vBus_V)).toEqual(Array.from(b.mean.vBus_V));
    expect(a.summary.steps).toBe(b.summary.steps);
  }, 60000);
  it('worker protocol: progress messages then a result with the same shape', () => {
    const msgs: WorkerResponse[] = [];
    handleWorkerMessage({ type: 'run', id: 1, params: mk(0.05, 2), progressEvery_s: 1800 }, (r) => msgs.push(r));
    expect(msgs.filter((m) => m.type === 'progress').length).toBeGreaterThanOrEqual(2);
    const last = msgs[msgs.length - 1];
    expect(last.type).toBe('result');
    if (last.type === 'result') expect(last.result.t_s.length).toBe(Math.ceil(0.05 * 86400 / 60));
  }, 60000);
});
