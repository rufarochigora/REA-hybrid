import { describe, expect, it } from 'vitest';
import {
  ARCHETYPES, BETZ, CONFIGS, DESIGN_FIELDS, EnergyManager, Rng, Simulation, activeLoads, airDensity, buildTurbine, dailyEnergyWh,
  defaultDesign, defaultParams, engineeringChecks, inaCurrent, ocvAt, pvPowerCell, runConfigurations, runSimulation,
  runTurbineComparison, setPath, sizeEqualRated, validateDesign, weibullEnergy, parsePowerCurveCsv, getPath,
} from '../src/index';
import type { ArchetypeId, SimParams } from '../src/index';

const P = (over: Partial<SimParams['scenario']> = {}): SimParams => {
  const p = defaultParams();
  p.scenario = { ...p.scenario, stepMin: 60, ...over };
  return p;
};
const check = (id: string) => engineeringChecks(defaultDesign()).find((c) => c.id === id)!.value;

describe('design checks (Section 4.2)', () => {
  it('matches the proposal numbers', () => {
    expect(check('eta')).toBeCloseTo(0.76, 2);
    expect(check('pv-base')).toBeCloseTo(59.2, 1);
    expect(check('pv-stress')).toBeCloseTo(90.8, 1);
    expect(check('pv-stress-low')).toBeCloseTo(100.9, 1);
    expect(check('bat-ess')).toBeCloseTo(168.4, 1);
    expect(check('bat-ess') / 12.8).toBeCloseTo(13.2, 1);
    expect(check('aut-ess')).toBeCloseTo(1.52, 2);
    expect(check('aut-base')).toBeCloseTo(0.86, 2);
    expect(check('aut-stress')).toBeCloseTo(0.56, 2);
    expect(check('ichg')).toBeCloseTo(15.65, 2);
    expect(check('pw5')).toBeCloseTo(66, 0);
    expect(check('pwr')).toBeCloseTo(613, 0);
    expect(check('dump')).toBeCloseTo(138.2, 1);
    expect(check('dv-pv')).toBeCloseTo(2.4, 1);
    expect(check('dv-wt')).toBeCloseTo(0.47, 1);
    expect(check('loss-wt')).toBeCloseTo(6.2, 0);
  });
  it('load profiles', () => {
    const d = defaultDesign();
    expect(dailyEnergyWh(activeLoads(d, 'baseline'))).toBe(225);
    expect(dailyEnergyWh(activeLoads(d, 'stress'))).toBe(345);
    expect(dailyEnergyWh(activeLoads(d, 'essential'))).toBe(128);
  });
  it('air density reference points', () => {
    expect(airDensity(0)).toBeCloseTo(1.225, 3);
    expect(airDensity(1000)).toBeCloseTo(1.068, 3);
    expect(airDensity(1400)).toBeCloseTo(1.02, 3);
  });
  it('warns when charge current exceeds recommendation', () => {
    expect(engineeringChecks(defaultDesign()).find((c) => c.id === 'ichg')!.status).toBe('warn');
  });
  it('validates fields and cross-fields', () => {
    expect(validateDesign(defaultDesign())).toEqual([]);
    const bad = setPath(defaultDesign(), 'battery.lvdCloseV', 11.0);
    expect(validateDesign(bad).some((e) => e.includes('LVD1'))).toBe(true);
    expect(DESIGN_FIELDS.every((f) => Number.isFinite(getPath(defaultDesign(), f.path)))).toBe(true);
  });
});

describe('turbine library', () => {
  const d = defaultDesign();
  const rho = 1.02;
  it('WT1 reference points', () => {
    const t = buildTurbine({ archetype: 'wt1', sizing: 'equalArea', matchSpeeds: false }, d);
    const ref: [number, number][] = [[4, 3.3], [5, 8.7], [6, 16.7], [7, 27.9], [8, 42.9], [9, 62.1], [10, 86.1], [10.5, 100]];
    for (const [v, p] of ref) expect(t.power(v, rho)).toBeCloseTo(p, 0);
    expect(t.power(2.9, rho)).toBe(0);
    expect(t.power(15, rho)).toBe(100);
    expect(t.power(25, rho)).toBe(0);
    expect(t.sweptAreaM2).toBeCloseTo(1.039, 3);
  });
  const ids = Object.keys(ARCHETYPES) as ArchetypeId[];
  for (const id of ids) {
    for (const sizing of ['equalArea', 'equalRated'] as const) {
      it(`${id} ${sizing}: cut-in, cut-out, rated cap and Betz`, () => {
        const t = buildTurbine({ archetype: id, sizing, matchSpeeds: false }, d);
        expect(t.power(t.cutIn - 0.01, rho)).toBe(0);
        expect(t.power(t.cutOut, rho)).toBe(0);
        expect(t.power(t.cutOut + 5, rho)).toBe(0);
        for (let v = 0; v < 30; v += 0.5) expect(t.power(v, rho)).toBeLessThanOrEqual(t.ratedW + 1e-9);
        for (let l = 0; l < 15; l += 0.1) expect(t.cp(l)).toBeLessThanOrEqual(BETZ);
        expect(ARCHETYPES[id].cpMax).toBeLessThanOrEqual(BETZ);
      });
    }
  }
  it('equal-rated sizing formula and result', () => {
    const a = sizeEqualRated(100, rho, 0.3, 11, 0.9);
    expect(a).toBeCloseTo((2 * 100) / (rho * 0.3 * 11 ** 3 * 0.9), 10);
    const t = buildTurbine({ archetype: 'darrieus', sizing: 'equalRated', matchSpeeds: false }, d);
    expect(t.sweptAreaM2).toBeCloseTo(sizeEqualRated(100, rho, 0.3, 11, 0.9), 6);
    expect(t.power(11, rho)).toBeCloseTo(100, 3);
  });
  it('equal-area sizing keeps A = 1.039', () => {
    for (const id of ids) expect(buildTurbine({ archetype: id, sizing: 'equalArea', matchSpeeds: false }, d).sweptAreaM2).toBeCloseTo(1.039, 3);
  });
  it('uploaded curve replaces the assumed one', () => {
    const curve = parsePowerCurveCsv('v,p\n3,0\n6,20\n10,80\n');
    const t = buildTurbine({ archetype: 'custom', sizing: 'equalArea', matchSpeeds: false, curve }, d);
    expect(t.power(8, rho)).toBeCloseTo(50, 5);
  });
  it('Weibull energy at 4 m/s is of the order of 8 W', () => {
    const t = buildTurbine({ archetype: 'wt1', sizing: 'equalArea', matchSpeeds: false }, d);
    expect(weibullEnergy(t, 4, rho).meanPowerW).toBeGreaterThan(6);
    expect(weibullEnergy(t, 4, rho).meanPowerW).toBeLessThan(11);
  });
});

describe('models', () => {
  it('PV at STC', () => {
    expect(pvPowerCell(100, 1000, 25)).toBeCloseTo(100 * 0.97 * 0.96 * 0.98, 6);
    expect(pvPowerCell(100, 0, 25)).toBe(0);
  });
  it('PV-only baseline day gives roughly 400-440 Wh at 5.0 PSH', () => {
    const p = P({ days: 10, pvEnabled: true, windEnabled: false, stepMin: 10 });
    const r = runSimulation(p);
    const perDay = r.summary.ePv / 10;
    expect(perDay).toBeGreaterThan(350);
    expect(perDay).toBeLessThan(480);
  });
  it('OCV curve is monotone and in range', () => {
    let prev = 0;
    for (let s = 0; s <= 1; s += 0.01) { const v = ocvAt(s); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
    expect(ocvAt(0.1)).toBeCloseTo(12.0, 1);
  });
  it('INA226 quantisation: Sh3 resolution is 1.25 mA', () => {
    expect(inaCurrent(1, 2).lsbmA).toBeCloseTo(1.25, 6);
    expect(inaCurrent(20, 2).shuntmV).toBeCloseTo(40, 1);
    expect(inaCurrent(1000, 2).shuntmV).toBeLessThanOrEqual(81.93);
  });
});

describe('reproducibility and conservation', () => {
  it('same seed reproduces exactly, different seed differs', () => {
    const a = runSimulation(P({ days: 5 }));
    const b = runSimulation(P({ days: 5 }));
    const c = runSimulation(P({ days: 5, seed: 7 }));
    expect(a.series.pPv).toEqual(b.series.pPv);
    expect(a.series.pWind).toEqual(b.series.pWind);
    expect(a.series.pPv).not.toEqual(c.series.pPv);
    expect(new Rng(1).next()).toBe(new Rng(1).next());
  });
  it('weather is independent of configuration', () => {
    const r = runConfigurations(P({ days: 4 }));
    const pv = r.filter((x) => x.config.pv).map((x) => x.result.series.pPv.join());
    expect(new Set(pv).size).toBe(1);
  });
  for (const stepMin of [1, 15, 60]) {
    for (const cfg of CONFIGS) {
      it(`energy balance holds: config ${cfg.id}, ${stepMin} min`, () => {
        const p = P({ days: 4, stepMin, profile: 'stress', psh: 3.2, clearnessA: 2, clearnessB: 3, initialSoc: 0.5 });
        const out = runConfigurations(p, [cfg.id])[0].result.summary;
        expect(Math.abs(out.conservationGen)).toBeLessThan(1e-6);
        expect(Math.abs(out.conservationServed)).toBeLessThan(1e-6);
        expect(out.eServed + out.eUnserved).toBeCloseTo(out.eDemand, 6);
      });
    }
  }
  it('30-day hourly run is fast', () => {
    const t0 = Date.now();
    runSimulation(P({ days: 30 }));
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('battery, SoC estimator, management', () => {
  it('SoC stays above the deep-sleep level (only L2 sits upstream of LVD1) and LVD protects the battery with management OFF', () => {
    const p = P({ days: 6, profile: 'stress', psh: 1.5, clearnessA: 2, clearnessB: 3, windMean: 3, initialSoc: 0.4, managementEnabled: false, stepMin: 5 });
    const r = runSimulation(p);
    expect(Math.min(...r.series.socTrue)).toBeGreaterThanOrEqual(p.design.battery.deepSleepSoc - 1e-6);
    expect(r.summary.lvdEvents).toBeGreaterThan(0);
  });
  it('management sheds in order and lowers essential outage vs OFF in a bad spell', () => {
    const base = { days: 6, profile: 'stress' as const, psh: 2, clearnessA: 2, clearnessB: 3, windMean: 3, initialSoc: 0.6, stepMin: 5 };
    const on = runSimulation(P({ ...base, managementEnabled: true }));
    const off = runSimulation(P({ ...base, managementEnabled: false }));
    expect(on.summary.shedEvents).toBeGreaterThan(0);
    expect(on.summary.essentialOutageHours).toBeLessThanOrEqual(off.summary.essentialOutageHours);
  });
  it('shedding hysteresis and 5-minute dwell', () => {
    const d = defaultDesign();
    const m = new EnergyManager();
    expect(m.update(0.49, 13, 0, d).tier).toBe(1);
    expect(m.update(0.34, 13, 1, d).blocked).toBe(true); // dwell
    expect(m.tier()).toBe(1);
    expect(m.update(0.34, 13, 5, d).tier).toBe(2);
    expect(m.update(0.52, 13, 20, d).tier).toBe(1); // tier 2 restores at 0.35+0.15=0.50; tier 1 still holds until 0.65
  });
  it('restore threshold is shed + 15 points', () => {
    const d = defaultDesign();
    const m = new EnergyManager();
    m.update(0.45, 13, 0, d);
    expect(m.tier()).toBe(1);
    m.update(0.64, 13, 10, d);
    expect(m.tier()).toBe(1);
    m.update(0.65, 13, 20, d);
    expect(m.tier()).toBe(0);
  });
  it('sensor offset makes the estimate drift and resync corrects it', () => {
    const p = P({ days: 8, stepMin: 5, faults: [{ type: 'sensorOffset', startHour: 0, endHour: 24 * 30, magnitude: 0.1 }], managementEnabled: false });
    const r = runSimulation(p);
    expect(r.summary.maxSocEstError).toBeGreaterThan(0.01);
    expect(r.summary.resyncEvents).toBeGreaterThan(0);
    const clean = runSimulation(P({ days: 8, stepMin: 5, managementEnabled: false }));
    expect(clean.summary.maxSocEstError).toBeLessThan(r.summary.maxSocEstError);
  });
});

describe('fail-safe faults', () => {
  it('battery disconnected: K0 brakes the turbine, PV stops, loads dead', () => {
    const p = P({ days: 1, stepMin: 10, faults: [{ type: 'batteryDisconnected', startHour: 10, endHour: 14 }] });
    const sim = new Simulation(p);
    let rec = sim.step();
    while (!sim.done) { rec = sim.step(); if (rec.t >= 11 * 60) break; }
    expect(rec.k0).toBe(1);
    expect(rec.pPv).toBe(0);
    expect(rec.pWind).toBe(0);
    expect(rec.rotorRpm).toBe(0);
    expect(rec.pServed).toBe(0);
  });
  it('comms loss opens K1-K3 while essential loads continue', () => {
    const p = P({ days: 1, stepMin: 10, faults: [{ type: 'commsLoss', startHour: 11, endHour: 14 }] });
    const sim = new Simulation(p);
    let rec = sim.step();
    while (!sim.done) { rec = sim.step(); if (rec.t >= 12 * 60) break; }
    expect(rec.loadState.L4).toBe('relay');
    expect(rec.served.L2).toBeGreaterThan(0);
    expect(rec.k1 + rec.k2 + rec.k3).toBe(0);
  });
  it('overspeed trips the brake', () => {
    const p = P({ days: 1, stepMin: 10, faults: [{ type: 'overspeed', startHour: 0, endHour: 24 }] });
    const r = runSimulation(p);
    expect(r.summary.eWind).toBe(0);
    expect(Math.min(...r.series.k0)).toBe(1);
  });
  it('manual brake and isolator S1 control sources', () => {
    const p = P({ days: 1, stepMin: 10 });
    p.scenario.controls.swB = true; p.scenario.controls.s1 = false;
    const r = runSimulation(p);
    expect(r.summary.ePv + r.summary.eWind).toBe(0);
  });
  it('dumps wind surplus into RD when the battery is full', () => {
    const r = runSimulation(P({ days: 3, windMean: 7, initialSoc: 1, stepMin: 10 }));
    expect(r.summary.eDump).toBeGreaterThan(0);
  });
});

describe('turbine comparison', () => {
  it('uses identical weather for every turbine', () => {
    const specs = (['wt1', 'savonius', 'darrieus'] as ArchetypeId[]).map((a) => ({ archetype: a, sizing: 'equalArea' as const, matchSpeeds: false }));
    const out = runTurbineComparison(P({ days: 3 }), specs);
    expect(out[0].result.series.pPv).toEqual(out[1].result.series.pPv);
    expect(out[0].result.series.v).toEqual(out[2].result.series.v);
    expect(out[0].result.summary.eWind).not.toBe(out[1].result.summary.eWind);
  });
});
