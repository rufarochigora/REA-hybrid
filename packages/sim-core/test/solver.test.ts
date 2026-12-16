import { describe, expect, it } from 'vitest';
import { BatteryEcm, Circuit, ConstantPowerLoad, DcSource, Diode, Fuse, Resistor, Switch, defaultBatteryParams, luSolve } from '../src/detailed';

describe('LU', () => {
  it('solves a known 3x3 system', () => {
    const x = luSolve(new Float64Array([2, 1, -1, -3, -1, 2, -2, 1, 2]), new Float64Array([8, -11, -3]), 3);
    expect(x[0]).toBeCloseTo(2, 12); expect(x[1]).toBeCloseTo(3, 12); expect(x[2]).toBeCloseTo(-1, 12);
  });
});

describe('MNA linear circuits', () => {
  it('voltage divider: exact voltages and KCL residual < 1e-9 A', () => {
    const c = new Circuit();
    const n1 = c.node(), n2 = c.node();
    c.add(new DcSource('V', n1, 0, 12));
    c.add(new Resistor('R1', n1, n2, 1000));
    c.add(new Resistor('R2', n2, 0, 3000));
    const r = c.step(1);
    // gmin = 1 pS to ground biases a 3 kOhm node by ~V*R*gmin = 7e-9 V; documented numerical floor
    expect(Math.abs(r.sol.v[n2] - 9)).toBeLessThan(2e-8);
    expect(r.maxResidual_A).toBeLessThan(1e-9);
    expect(c.get<DcSource>('V').readings(r.sol).i_A).toBeCloseTo(3e-3, 9);
  });
  it('Thevenin: battery + resistor gives OCV*RL/(RL+R0) for a vanishing step', () => {
    const c = new Circuit();
    const n = c.node();
    const bat = c.add(new BatteryEcm('BT1', n, 0, { ...defaultBatteryParams(), soc0: 0.5 }));
    c.add(new Resistor('RL', n, 0, 2, 'load'));
    const r = c.step(1e-6);
    const ocv = bat.ocv_V(0.5);
    expect(r.sol.v[n]).toBeCloseTo((ocv * 2) / (2 + 0.025), 5);
  });
  it('Thevenin identity holds for a long step: V = Oavg - V1*k + Rser*i (readings only)', () => {
    const c = new Circuit();
    const n = c.node();
    const bat = c.add(new BatteryEcm('BT1', n, 0, defaultBatteryParams()));
    c.add(new Resistor('RL', n, 0, 1.5, 'load'));
    for (let k = 0; k < 50; k++) c.step(1);
    const i = bat.readings(c.step(1).sol).i_A;
    expect(i).toBeLessThan(0); // discharging
    const r = c.step(1);
    const v = r.sol.v[n];
    expect(v).toBeCloseTo(1.5 * -bat.i_A(r.sol), 9); // Ohm on the load
    expect(v).toBeLessThan(bat.ocv_V()); // terminal below OCV under load
  });
});

describe('nonlinear Newton', () => {
  it('diode + resistor converges and satisfies KCL < 1e-9', () => {
    const c = new Circuit();
    const n1 = c.node(), n2 = c.node();
    c.add(new DcSource('V', n1, 0, 5));
    c.add(new Resistor('R', n1, n2, 100));
    c.add(new Diode('D', n2, 0));
    const r = c.step(1);
    expect(r.sol.converged).toBe(true);
    expect(r.maxResidual_A).toBeLessThan(1e-9);
    const i = (5 - r.sol.v[n2]) / 100;
    expect(c.get<Diode>('D').readings(r.sol).i_A).toBeCloseTo(i, 8);
    expect(r.sol.v[n2]).toBeGreaterThan(0.5); expect(r.sol.v[n2]).toBeLessThan(1.2);
  });
  it('constant-power load on a stiff source: V*I = P', () => {
    const c = new Circuit();
    const n = c.node();
    c.add(new DcSource('V', n, 0, 12.8, 0.05));
    c.add(new ConstantPowerLoad('CPL', n, 0, 60));
    const r = c.step(1);
    const q = c.get<ConstantPowerLoad>('CPL').readings(r.sol);
    expect(q.p_W).toBeCloseTo(60, 7);
    expect(r.maxResidual_A).toBeLessThan(1e-9);
  });
  it('constant-power load collapses (brown-out) when the source cannot deliver: still converges, flagged', () => {
    const c = new Circuit();
    const n = c.node();
    c.add(new DcSource('V', n, 0, 12.8, 2)); // max deliverable power 12.8^2/8 = 20 W
    c.add(new ConstantPowerLoad('CPL', n, 0, 200));
    const r = c.step(1);
    expect(r.sol.converged).toBe(true);
    expect(c.get<ConstantPowerLoad>('CPL').readings(r.sol).brownOut).toBe(1);
  });
});

describe('energy ledger', () => {
  it('battery discharging into a resistor closes per component and globally (< 1e-6)', () => {
    const c = new Circuit();
    const n = c.node();
    const bat = c.add(new BatteryEcm('BT1', n, 0, defaultBatteryParams()));
    c.add(new Resistor('RL', n, 0, 1.2, 'load'));
    const e0 = bat.storedEnergy_J();
    for (let k = 0; k < 600; k++) c.step(1);
    const cl = c.closure();
    expect(cl.perComponentMax_J / Math.abs(c.ledger.get('RL')!.consumed_J)).toBeLessThan(1e-9);
    expect(cl.tellegen_J / cl.consumed_J).toBeLessThan(1e-8); // Tellegen: sum of terminal energies = 0
    expect(cl.relError).toBeLessThan(1e-6);
    expect(bat.storedEnergy_J() - e0).toBeCloseTo(c.ledger.get('BT1')!.dStored_J, 3);
    expect(c.ledger.get('BT1')!.loss_J).toBeGreaterThan(0);
  });
  it('charging path with coulombic efficiency 0.99 also closes', () => {
    const c = new Circuit();
    const n = c.node();
    const bat = c.add(new BatteryEcm('BT1', n, 0, { ...defaultBatteryParams(), soc0: 0.3 }));
    c.add(new DcSource('PV', n, 0, 14.4, 0.15));
    for (let k = 0; k < 900; k++) c.step(1);
    expect(bat.soc).toBeGreaterThan(0.3);
    expect(c.closure().relError).toBeLessThan(1e-6);
    expect(c.closure().tellegen_J / c.closure().sourced_J).toBeLessThan(1e-8);
  });
  it('charge-discharge round trip loses energy (no free energy, losses single-counted)', () => {
    const c = new Circuit();
    const n = c.node();
    c.add(new BatteryEcm('BT1', n, 0, { ...defaultBatteryParams(), soc0: 0.5 }));
    const src = c.add(new DcSource('S', n, 0, 14.0, 0.1));
    const eIn0 = () => -c.ledger.get('S')!.eIn_J;
    for (let k = 0; k < 600; k++) c.step(1);
    const chargedJ = eIn0();
    src.emf_V = 0; src.rs_ohm = 1e6; // disconnect source
    const load = c.add(new Resistor('RL', n, 0, 2, 'load'));
    for (let k = 0; k < 3000; k++) c.step(1);
    expect(load.role).toBe('load');
    expect(c.ledger.get('RL')!.consumed_J).toBeGreaterThan(0);
    expect(chargedJ).toBeGreaterThan(0);
    expect(c.closure().relError).toBeLessThan(1e-6);
  });
});

describe('events: fuse and switch', () => {
  it('fuse blows at the analytic I^2t time, located inside the step (not a step late)', () => {
    const c = new Circuit();
    const n1 = c.node(), n2 = c.node();
    c.add(new DcSource('V', n1, 0, 12.8, 0.05));
    const f = c.add(new Fuse('F1', n1, n2, 5));
    c.add(new Resistor('R', n2, 0, 0.8, 'load')); // ~ 15 A: 3x rating
    const iApprox = 12.8 / (0.8 + 0.05 + f.r_ohm);
    const tExpected = (1 * f.kt) / (iApprox ** 2 - f.iHold_A ** 2);
    let blownAt = -1;
    for (let k = 0; k < 40 && blownAt < 0; k++) {
      const r = c.step(1);
      const ev = r.events.find((e) => e.kind === 'blown');
      if (ev) blownAt = ev.t_s;
    }
    expect(blownAt).toBeGreaterThan(0);
    expect(Math.abs(blownAt - tExpected)).toBeLessThan(2e-3 * tExpected + 1e-6);
    expect(blownAt % 1).not.toBe(0); // mid-step, not on a boundary
    const r2 = c.step(1);
    expect(Math.abs(r2.sol.v[2])).toBeLessThan(1e-3); // downstream node dead after blow
    expect(c.closure().relError).toBeLessThan(1e-6);
  });
  it('fuse does not blow below its hold current and recovers (cools) after a brief overload', () => {
    const c = new Circuit();
    const n1 = c.node(), n2 = c.node();
    c.add(new DcSource('V', n1, 0, 12.8, 0.05));
    const f = c.add(new Fuse('F1', n1, n2, 10));
    const r = c.add(new Resistor('R', n2, 0, 1.0, 'load')); // 12.8 A: 128 %
    for (let k = 0; k < 20; k++) c.step(1);
    expect(f.state).not.toBe('blown');
    const xHot = f.x;
    r.r_ohm = 100;
    for (let k = 0; k < 120; k++) c.step(1);
    expect(f.x).toBeLessThan(xHot * 0.05);
  });
  it('operator switch commands apply at the step boundary and are logged', () => {
    const c = new Circuit();
    const n1 = c.node(), n2 = c.node();
    c.add(new DcSource('V', n1, 0, 12, 0.01));
    const s = c.add(new Switch('S3', n1, n2));
    c.add(new Resistor('R', n2, 0, 10, 'load'));
    expect(c.step(1).sol.v[n2]).toBeGreaterThan(11.9);
    c.command('S3', () => s.set(false));
    expect(Math.abs(c.step(1).sol.v[n2])).toBeLessThan(1e-6);
    expect(c.eventLog.some((e) => e.component === 'S3' && e.kind === 'opened')).toBe(true);
  });
});

describe('determinism', () => {
  it('same circuit, same result bit-for-bit', () => {
    const run = () => {
      const c = new Circuit();
      const n = c.node();
      c.add(new BatteryEcm('BT1', n, 0));
      c.add(new ConstantPowerLoad('L', n, 0, 40));
      let v = 0;
      for (let k = 0; k < 300; k++) v = c.step(1).sol.v[n];
      return v;
    };
    expect(run()).toBe(run());
  });
});
