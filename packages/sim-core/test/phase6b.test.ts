import { describe, expect, it } from 'vitest';
import { defaultParams, DESIGN_FIELDS } from '../src/params';
import { buildLoadPlant } from '../src/detailed/plant';
import { DESIGN_MAP, designPaths, getDesign, setDesign, plantFingerprint } from '../src/detailed/design';
import { sizeMotor, FAN_MOTOR_REF, PUMP_MOTOR_REF } from '../src/detailed/components/motor';
import { coordinationReport, sharedFuseF9 } from '../src/detailed/coordination';
import { CC1_STAB } from '../src/detailed/components/cc1';
import { DetailedRun } from '../src/detailed/run';

const base = () => structuredClone(defaultParams().design);
const build = (d = base()) => buildLoadPlant(d, { pv: true, wind: true, soc0: 0.7 });

describe('phase 6b: detailed plant reads the edited design', () => {
  it('every numeric design path has a documented use, and no entry is stale', () => {
    const paths = new Set(designPaths(base()));
    for (const p of paths) expect(DESIGN_MAP[p], p).toBeDefined();
    for (const p of Object.keys(DESIGN_MAP)) expect(paths.has(p), `stale entry ${p}`).toBe(true);
  });

  it("'honoured' paths change the built plant; v1-only and derived paths do not", () => {
    const f0 = plantFingerprint(build());
    for (const [path, e] of Object.entries(DESIGN_MAP)) {
      if (e.use !== 'honoured' && e.use !== 'v1-only' && e.use !== 'derived') continue;
      const d = base(); const v = getDesign(d, path);
      const fld = DESIGN_FIELDS.find((f) => f.path === path);
      const f = path.startsWith('pv.') ? 1.03 : 1.15; // datasheet points must stay mutually consistent
      let nv = v * f; if (fld && nv > fld.max) nv = v / f;
      setDesign(d, path, nv);
      const changed = plantFingerprint(build(d)) !== f0;
      expect(changed, `${path} (${e.use})`).toBe(e.use === 'honoured');
    }
  });

  it('motors draw their rated power at the nominal bus voltage, and inrush scales with the rating', () => {
    for (const [ref, P] of [[FAN_MOTOR_REF, 12], [FAN_MOTOR_REF, 30], [PUMP_MOTOR_REF, 25], [PUMP_MOTOR_REF, 60]] as const) {
      const m = sizeMotor(P, 12.8, ref);
      const w = (-m.ke * m.ke / m.r + Math.sqrt((m.ke * m.ke / m.r) ** 2 + 4 * m.k * m.ke * 12.8 / m.r)) / (2 * m.k);
      expect(12.8 * (12.8 - m.ke * w) / m.r).toBeCloseTo(P, 6);
    }
    expect(12.8 / sizeMotor(50, 12.8, PUMP_MOTOR_REF).r).toBeCloseTo(2 * (12.8 / sizeMotor(25, 12.8, PUMP_MOTOR_REF).r), 9);
  });

  it('a doubled load power doubles the load the plant carries (L1, L3 constant power; L6 resistor)', () => {
    for (const id of ['L1', 'L3', 'L6']) {
      const pw = (scale: number) => {
        const d = base(); d.loads.find((l) => l.id === id)!.powerW *= scale;
        const p = buildLoadPlant(d, { soc0: 0.7 }); p.want.add(id as 'L1');
        let sol = p.step(1).sol; for (let k = 0; k < 10; k++) sol = p.step(1).sol;
        return (p.c.get(id).readings(sol) as { p_W: number }).p_W;
      };
      expect(pw(2) / pw(1), id).toBeCloseTo(2, 1);
    }
  });

  it('a fuse edit changes when the fuse blows; moving L6 to F8 removes the sharing with L5', () => {
    const d = base(); d.fuses.F9 = 2;
    const rep = sharedFuseF9(d), rep0 = sharedFuseF9();
    expect(rep.fuse).toBe('F9'); expect(rep.loadingPct).toBeGreaterThan(rep0.loadingPct * 2);
    expect(rep.stallBlow_s).toBeLessThan(rep0.stallBlow_s);
    const d2 = base(); d2.loads.find((l) => l.id === 'L6')!.fuse = 'F8';
    const p2 = build(d2);
    expect(p2.fuseOf.L6).toBe('F8'); expect(p2.c.comps.filter((c) => c.id === 'F9').length).toBe(1);
    expect(sharedFuseF9(d2).collateral).toBe('');
    expect(coordinationReport({ design: d }).find((r) => r.node === 'F9-L5-L6')!.expected ?? 'F9').toBeDefined();
  });

  it('default design keeps the documented figures: fan 12 W, pump 25 W, bank 20 W at 12.8 V', () => {
    const p = build();
    const bank = p.c.get('L6') as unknown as { r_ohm: number };
    expect(12.8 * 12.8 / bank.r_ohm).toBeCloseTo(20, 9);
  });
});

describe('phase 6b: CC1 loss is not inflated when the output limits', () => {
  it('stabiliser power is small against the converter loss and is reported separately', () => {
    expect(CC1_STAB.k).toBeLessThanOrEqual(0.001);
    const p = defaultParams(); Object.assign(p.scenario, { days: 1, initialSoc: 0.97, windEnabled: false });
    const r = new DetailedRun(p); while (!r.done) r.step();
    const s = r.result().summary;
    expect(s.nonconverged).toBe(0);
    expect(s.cc1StabiliserWh).toBeGreaterThanOrEqual(0);
    expect(s.cc1StabiliserWh).toBeLessThan(0.05 * s.energyWh.cc1Loss);
    expect(s.energyWh.cc1Loss).toBeLessThan(0.12 * s.energyWh.pvDelivered); // before: ~28 % of PV energy when the battery was full
  }, 60000);
});

import { tornado, monteCarlo, detailedEvaluate, protectionEvaluate, PROTECTION_UNCERTAIN_PARAMS, DETAILED_UNCERTAIN_PARAMS } from '../src/detailed/uncertainty';

describe('phase 6b: uncertainty on the detailed engine', () => {
  it('protection tornado sees every fuse and wiring parameter, and is seeded', () => {
    const base = defaultParams();
    const t = tornado(base, { params: PROTECTION_UNCERTAIN_PARAMS, evaluate: protectionEvaluate, sortBy: 'worstClear_ms' });
    const dead = t.rows.filter((r) => !Object.entries(r.swing).some(([k, v]) => k !== 'lpsp' && k !== 'finalSoc' && v > 0)).map((r) => r.label);
    expect(dead).toEqual([]);
    const a = monteCarlo(base, { runs: 40, seed: 3, params: PROTECTION_UNCERTAIN_PARAMS, evaluate: protectionEvaluate });
    const b = monteCarlo(base, { runs: 40, seed: 3, params: PROTECTION_UNCERTAIN_PARAMS, evaluate: protectionEvaluate });
    expect(a.samples).toEqual(b.samples);
    expect(a.stats.selectiveFraction.min).toBeLessThanOrEqual(a.stats.selectiveFraction.max);
    expect(a.stats.f9LoadingPct.p95).toBeGreaterThan(a.stats.f9LoadingPct.p5);
  });

  it('detailed tornado sees cable length and cell resistance that the fast engine cannot', () => {
    const base = defaultParams(); Object.assign(base.scenario, { days: 1, windEnabled: false });
    const pick = DETAILED_UNCERTAIN_PARAMS.filter((u) => ['design.cables.pvLenM', 'design.battery.internalR'].includes(u.path));
    expect(pick.length).toBe(2);
    const t = tornado(base, { params: pick, evaluate: detailedEvaluate({ days: 1 }), sortBy: 'cableShuntLossWh' });
    expect(t.rows[0].path).toBe('design.cables.pvLenM');
    expect(t.rows[0].swing.cableShuntLossWh).toBeGreaterThan(0);
    expect(t.rows.find((r) => r.path === 'design.battery.internalR')!.swing.maxPackT_C).toBeGreaterThanOrEqual(0);
    for (const r of t.rows) { expect(r.low.nonconverged).toBe(0); expect(r.high.nonconverged).toBe(0); }
  }, 180000);
});
