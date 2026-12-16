import { describe, expect, it } from 'vitest';
import { defaultParams } from '../src/params';
import { detailed as m } from '../src/index';

const params = (over: Partial<ReturnType<typeof defaultParams>['scenario']> = {}) => {
  const p = defaultParams();
  Object.assign(p.scenario, { days: 0.25, initialSoc: 0.6, ...over });
  return p;
};

describe('phase 6: fault library (Section 6)', () => {
  for (const c of m.FAULT_CASES) {
    it(`${c.id} [${c.outcome}]`, () => {
      const r = m.runFaultCase(c);
      expect(r.checks.filter((x) => !x.pass)).toEqual([]);
    }, 30000);
  }
});

describe('phase 6: defects found by the fault cases', () => {
  it('CC1 readings match the solved point even after the firmware has moved its reference', () => {
    const p = m.buildLoadPlant(defaultParams().design, { pv: true, soc0: 0.6 });
    p.setEnv({ g_Wm2: 900, ta_C: 25 });
    for (let k = 0; k < 240; k++) {
      const r = p.step(1);
      const pin = p.pv!.cc1.readings(r.sol).pin_W, src = p.pv!.arr.readings(r.sol).p_W;
      expect(pin).toBeLessThanOrEqual(src + 0.5);
    }
  });
  it('the pack cannot deliver charge it does not hold', () => {
    const p = m.buildLoadPlant(defaultParams().design, { soc0: 0.05, capacity_Ah: 1, managed: false });
    p.lvd.set = () => [];
    for (const l of ['L1', 'L4', 'L5'] as const) p.want.add(l);
    for (let k = 0; k < 600; k++) p.step(1);
    for (const c of p.pack.cells) expect(c.soc).toBeGreaterThan(-0.03);
  });
  it('true MPP includes soiling', () => {
    const a = new m.PvArray('PV', 1, 0, m.extractPvParams(m.defaultPvDatasheet()));
    const clean = a.mpp().p_W;
    a.soiling = 0.7;
    expect(a.mpp().p_W / clean).toBeGreaterThan(0.65);
    expect(a.mpp().p_W / clean).toBeLessThan(0.75);
  });
});

describe('phase 6: protection coordination', () => {
  const rows = m.coordinationReport();
  const get = (node: string, wiring: string) => rows.find((r) => r.node === node && r.wiring === wiring)!;
  it('analytic prospective current agrees with the circuit solver within 8 %', () => {
    const p = m.buildLoadPlant(defaultParams().design, { soc0: 0.8 });
    for (let k = 0; k < 5; k++) p.step(1);
    m.injectFault(p, { kind: 'short', node: 'L1' });
    const r = p.c.step(1e-6);
    expect(Math.abs(p.pack.i_A(r.sol)) / get('L1', 'none').i_A).toBeGreaterThan(0.92);
    expect(Math.abs(p.pack.i_A(r.sol)) / get('L1', 'none').i_A).toBeLessThan(1.08);
  });
  it('without wiring resistance the BMS trips before any branch fuse; with it the branch fuses are selective', () => {
    expect(get('L1', 'none').first).toBe('BMS');
    expect(get('L1', 'none').selective).toBe(false);
    for (const n of ['L1', 'L3', 'L4', 'F9-L5-L6']) expect(get(n, 'assumed').selective).toBe(true);
  });
  it('a stalled pump blows the shared fuse F9 and takes L6 with it', () => {
    const f = m.sharedFuseF9();
    expect(f.loadingPct).toBeLessThan(100);
    expect(f.stallBlow_s).toBeLessThan(5);
  });
});

describe('phase 6: scenario faults in the run driver, and KPIs', () => {
  it('applies and clears a timed fault at its edges', () => {
    const p = params({ faults: [{ type: 'commsLoss', startHour: 1, endHour: 2 }] });
    const run = new m.DetailedRun(p);
    run.runUntil(3600);
    expect(run.plant.st.comms).toBe(false);
    run.step();
    expect(run.plant.st.comms).toBe(true);
    run.runUntil(7200);
    run.step();
    expect(run.plant.st.comms).toBe(false);
  });
  it('gives KPIs in their physical ranges and stays converged and closed', () => {
    const { result, kpi } = m.runWithKpis(params({ days: 0.5, startDayOfYear: 15 }));
    expect(result.summary.nonconverged).toBe(0);
    expect(result.summary.closureRelError).toBeLessThan(1e-6);
    expect(kpi.lpsp).toBeGreaterThanOrEqual(0);
    expect(kpi.lpsp).toBeLessThanOrEqual(1);
    expect(kpi.minCell_V).toBeGreaterThan(2.4);
    if (kpi.cc1Eff !== null) expect(kpi.cc1Eff).toBeLessThan(1);
    if (kpi.mpptTrackingEff !== null) expect(kpi.mpptTrackingEff).toBeLessThanOrEqual(1.001);
  }, 60000);
});

describe('phase 6: Monte Carlo and tornado', () => {
  const p = params({ days: 3, profile: 'stress', initialSoc: 0.5 });
  it('is seeded, bounded and ordered', () => {
    const a = m.monteCarlo(p, { runs: 40, seed: 3 }), b = m.monteCarlo(p, { runs: 40, seed: 3 });
    expect(a.samples).toEqual(b.samples);
    expect(a.lpsp.p5).toBeLessThanOrEqual(a.lpsp.p50);
    expect(a.lpsp.p50).toBeLessThanOrEqual(a.lpsp.p95);
    expect(m.monteCarlo(p, { runs: 1e6, evaluate: () => ({ lpsp: 0, finalSoc: 1 }) }).runs).toBe(500);
  });
  it('every listed parameter moves a result in at least one scenario (no dead inputs)', () => {
    const cases = [params({ days: 7, profile: 'stress', initialSoc: 0.5 }), params({ days: 7, profile: 'stress', initialSoc: 0.5, windEnabled: false, psh: 3 }), params({ days: 7, profile: 'stress', initialSoc: 0.5, pvEnabled: false, windMean: 3.5 })];
    const moved = new Set<string>();
    for (const c of cases) for (const r of m.tornado(c).rows) if (r.swingLpsp + r.swingSoc > 1e-9) moved.add(r.path);
    expect(m.UNCERTAIN_PARAMS.map((u) => u.path).filter((x) => !moved.has(x))).toEqual([]);
  });
  it('tornado is sorted by LPSP swing', () => {
    const t = m.tornado(p);
    expect(t.rows.length).toBe(m.UNCERTAIN_PARAMS.length);
    for (let i = 1; i < t.rows.length; i++) expect(t.rows[i - 1].swingLpsp).toBeGreaterThanOrEqual(t.rows[i].swingLpsp);
    expect(t.rows[0].swingLpsp + t.rows[0].swingSoc).toBeGreaterThan(0);
  });
});
