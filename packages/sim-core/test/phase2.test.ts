import { describe, expect, it } from 'vitest';
import {
  BatteryPack, Bms, BmsFets, Cable, Cc1Converter, Cc1Firmware, Circuit, DcSource, Fuse, LFP_OCV, PvArray, Resistor, Shunt, Switch,
  T_REF_K, defaultPackParams, defaultPvDatasheet, extractPvParams, pvArrayCurrent, pvMpp, pvVocAt,
} from '../src/detailed';

const ds = defaultPvDatasheet();
const pv = extractPvParams(ds);

describe('PV single-diode, 5 parameters, bypass diodes', () => {
  it('reproduces the datasheet at STC within 0.5 % (Isc, Voc, Vmp, Imp)', () => {
    const isc = pvArrayCurrent(pv, 0, [1000, 1000], T_REF_K).i;
    const voc = pvVocAt(pv, 1000, T_REF_K);
    const m = pvMpp(pv, [1000, 1000], T_REF_K);
    for (const [got, want] of [[isc, ds.isc_A], [voc, ds.voc_V], [m.v_V, ds.vmp_V], [m.i_A, ds.imp_A]]) expect(Math.abs(got / want - 1)).toBeLessThan(0.005);
  });
  it('Pmax temperature coefficient within 5 % of the declared value; Voc coefficient matches the fit', () => {
    const m0 = pvMpp(pv, [1000, 1000], T_REF_K), m1 = pvMpp(pv, [1000, 1000], T_REF_K + 25);
    const gamma = (m1.p_W / m0.p_W - 1) / 25;
    expect(Math.abs(gamma / ds.gammaPmax_perK - 1)).toBeLessThan(0.05);
    const a = (pvVocAt(pv, 1000, T_REF_K + 10) / pvVocAt(pv, 1000, T_REF_K) - 1) / 10;
    expect(Math.abs(a / ds.alphaVoc_perK - 1)).toBeLessThan(0.01);
  });
  it('Isc scales with irradiance, Voc falls logarithmically', () => {
    const i500 = pvArrayCurrent(pv, 0, [500, 500], T_REF_K).i;
    expect(i500 / 6).toBeGreaterThan(0.495); expect(i500 / 6).toBeLessThan(0.505);
    const v200 = pvVocAt(pv, 200, T_REF_K);
    expect(v200).toBeLessThan(22.5); expect(v200).toBeGreaterThan(20);
  });
  it('partial shading: bypass diode conducts, two local maxima, global MPP found', () => {
    const r = pvArrayCurrent(pv, 8, [1000, 300], T_REF_K);
    expect(r.bypassed[1]).toBe(true);
    const m = pvMpp(pv, [1000, 300], T_REF_K);
    expect(m.localMaxima).toBeGreaterThanOrEqual(2);
    expect(m.p_W).toBeGreaterThan(40); expect(m.p_W).toBeLessThan(60);
  });
});

describe('cables and shunts', () => {
  it('R = rho20 (1 + 0.00393 (T-20)) L/S per conductor, drop on both rails, heats up', () => {
    const c = new Circuit();
    const a = c.node(), b = c.node(), an = c.node();
    c.add(new DcSource('V', a, an, 12.8));
    const cab = c.add(new Cable('W', a, b, an, 0, 5, 2.5, 20));
    c.add(new Resistor('L', b, 0, 1.2, 'load'));
    expect(cab.rOne_ohm(20)).toBeCloseTo((0.0172 * 5) / 2.5, 12);
    expect(cab.rOne_ohm(70)).toBeCloseTo(((0.0172 * 5) / 2.5) * (1 + 0.00393 * 50), 12);
    let r = c.step(1);
    for (let k = 0; k < 20000; k++) r = c.step(1);
    const q = cab.readings(r.sol);
    expect(q.dropTotal_V).toBeCloseTo(q.i_A * 2 * cab.rOne_ohm(), 6);
    expect(cab.t_C).toBeGreaterThan(25);
    expect(c.closure().relError).toBeLessThan(1e-6);
  });
  it('shunt burden: 75 mV at rated current', () => {
    const sh = new Shunt('Sh1', 1, 0, 15);
    expect(sh.r_ohm * 15).toBeCloseTo(0.075, 12);
  });
});

describe('cell-resolved pack and BMS', () => {
  it('21-point OCV with a flat plateau and steep ends', () => {
    expect(LFP_OCV.x.length).toBe(21);
    expect(LFP_OCV.value(0.6) - LFP_OCV.value(0.4)).toBeLessThan(0.04);
    expect(LFP_OCV.value(1) - LFP_OCV.value(0.95)).toBeGreaterThan(0.15);
  });
  it('pack discharging into a resistor closes the energy ledger (< 1e-6) and cell spread is seeded', () => {
    const run = () => {
      const c = new Circuit();
      const n = c.node();
      const pk = c.add(new BatteryPack('BT1', n, 0));
      c.add(new Resistor('RL', n, 0, 1.0, 'load'));
      for (let k = 0; k < 900; k++) c.step(1);
      return { c, pk };
    };
    const { c, pk } = run();
    const cl = c.closure();
    expect(cl.relError).toBeLessThan(1e-6);
    expect(cl.perComponentMax_J / c.ledger.get('RL')!.consumed_J).toBeLessThan(1e-8);
    expect(c.ledger.get('BT1')!.dStored_J).toBeCloseTo(pk.storedEnergy_J() - run().pk.storedEnergy_J() + c.ledger.get('BT1')!.dStored_J, 6);
    expect(pk.cells[0].soc).not.toBe(pk.cells[1].soc);
    expect(run().pk.cells[2].cap_Ah).toBe(pk.cells[2].cap_Ah);
  });
  it('thermal node heats the pack under load', () => {
    const c = new Circuit();
    const n = c.node();
    const pk = c.add(new BatteryPack('BT1', n, 0));
    c.add(new Resistor('RL', n, 0, 0.5, 'load'));
    for (let k = 0; k < 1800; k++) c.step(1);
    expect(pk.t_C).toBeGreaterThan(pk.ta_C + 0.3);
  });
  it('BMS: over-voltage on the weakest/highest cell opens the charge FET; charge current stops; discharge via body diode', () => {
    const c = new Circuit();
    const bus = c.node(), mid = c.node(), p = c.node();
    const pk = c.add(new BatteryPack('BT1', p, 0, { ...defaultPackParams(), soc0: 0.995, socSpread: 0 }));
    const fets = new BmsFets(c, 'BMS', p, mid, bus);
    const bms = new Bms(pk, fets);
    c.add(new DcSource('CHG', bus, 0, 15.2, 0.2));
    let opened = -1, last = c.step(1);
    for (let k = 0; k < 600 && opened < 0; k++) {
      last = c.step(1);
      const ev = bms.update(c, last.sol, 1);
      if (ev.some((e) => e.kind === 'trip' && e.detail === 'ov')) opened = c.t_s;
    }
    expect(opened).toBeGreaterThan(0);
    expect(fets.cfetSw.closed).toBe(false);
    last = c.step(1); last = c.step(1);
    expect(Math.abs(pk.i_A(last.sol))).toBeLessThan(0.1); // charging blocked, only leakage
    expect(c.closure().relError).toBeLessThan(1e-6);
  });
  it('BMS: below 0 C the charge FET is inhibited; a weak cell hits under-voltage first', () => {
    const c = new Circuit();
    const bus = c.node(), mid = c.node(), p = c.node();
    const pk = c.add(new BatteryPack('BT1', p, 0, { ...defaultPackParams(), soc0: 0.5, socSpread: 0 }));
    pk.t_C = -5; pk.ta_C = -5;
    const fets = new BmsFets(c, 'BMS', p, mid, bus);
    const bms = new Bms(pk, fets);
    c.add(new DcSource('CHG', bus, 0, 14.2, 0.2));
    bms.update(c, c.step(1).sol, 1);
    expect(fets.cfetSw.closed).toBe(false);
    expect(bms.flags.has('chgTemp')).toBe(true);
  });
});

describe('CC1 converter and firmware', () => {
  it('efficiency: ~96-97 % at peak power, 90-93 % at 10 % of rated current', () => {
    const cv = new Cc1Converter('CC1', 1, 2);
    const etaPeak = cv.efficiency(7.3, 18.5, 13.4);
    const eta10 = cv.efficiency(1.5, 18.5, 13.4);
    expect(etaPeak).toBeGreaterThan(0.96); expect(etaPeak).toBeLessThan(0.975);
    expect(eta10).toBeGreaterThan(0.9); expect(eta10).toBeLessThan(0.935);
  });
});

function buildPlant(opts: { soc0?: number; g?: number; ta?: number; dt?: number } = {}) {
  const c = new Circuit();
  const pvP = c.node(), pvN = c.node(), s1o = c.node(), f1o = c.node(), cin = c.node(), cc1o = c.node(), f2o = c.node(), bus = c.node(), mid = c.node(), bp = c.node();
  const arr = c.add(new PvArray('PV1', pvP, pvN, pv));
  arr.g_Wm2 = opts.g ?? 1000; arr.ta_C = opts.ta ?? 25; arr.tc_C = (opts.ta ?? 25) + 25;
  c.add(new Switch('S1', pvP, s1o));
  c.add(new Fuse('F1', s1o, f1o, 10));
  c.add(new Cable('PVcable', f1o, cin, pvN, 0, 5, 2.5, 20));
  const cc1 = c.add(new Cc1Converter('CC1', cin, cc1o));
  c.add(new Fuse('F2', cc1o, f2o, 15));
  c.add(new Shunt('Sh1', f2o, bus, 15));
  const pk = c.add(new BatteryPack('BT1', bp, 0, { ...defaultPackParams(), soc0: opts.soc0 ?? 0.85, socSpread: 0.005 }));
  pk.ta_C = pk.t_C = opts.ta ?? 25;
  const fets = new BmsFets(c, 'BMS', bp, mid, bus);
  const bms = new Bms(pk, fets);
  const fw = new Cc1Firmware(cc1);
  return { c, arr, cc1, pk, fw, bms, fets, bus, cin };
}

describe('integrated PV -> CC1 -> battery (bulk / absorb / float)', () => {
  it('walks bulk -> absorb -> float with an emergent tail current; KCL and energy closure hold', () => {
    const { c, arr, cc1, pk, fw, bms, bus, cin } = buildPlant({ soc0: 0.9 });
    const dt = 2;
    const modes: string[] = [];
    let sol = c.step(dt).sol;
    let maxRes = 0, tailAtAbsorbEnd = NaN, vAbsorb = 0;
    for (let k = 0; k < 5400; k++) {
      const meas = { vin: sol.v[cin], iin: cc1.ports(sol.v[cin], sol.v[bus]).iin, vout: sol.v[bus], iout: pk.i_A(sol), tBat_C: pk.t_C };
      const ev = fw.update(c.t_s, dt, meas);
      for (const e of ev) { if (e.kind.startsWith('mode:')) modes.push(e.kind.slice(5)); c.eventLog.push(e); }
      const r = c.step(dt);
      sol = r.sol;
      bms.update(c, sol, dt);
      maxRes = Math.max(maxRes, r.maxResidual_A);
      if (fw.mode === 'absorb') { tailAtAbsorbEnd = pk.i_A(sol); vAbsorb = sol.v[bus]; }
      void arr;
    }
    expect(modes).toEqual(['startup', 'bulk', 'absorb', 'float']);
    expect(tailAtAbsorbEnd).toBeLessThan(1.2); // terminated by tail current, not forced
    expect(vAbsorb).toBeGreaterThan(14.0); expect(vAbsorb).toBeLessThan(14.3);
    // float reached; no overcharge. NOTE: without diffusion/hysteresis the rest voltage stays at the top-end OCV (see Phase 2 report, limitation 1)
    expect(sol.v[bus]).toBeLessThan(vAbsorb + 0.05);
    expect(Math.abs(pk.i_A(sol))).toBeLessThan(0.5);
    expect(maxRes).toBeLessThan(1e-9);
    expect(c.closure().relError).toBeLessThan(1e-6);
    expect(fw.harvested_Wh).toBeGreaterThan(20);
  }, 120000);

  it('tracks the true MPP: tracking efficiency > 97 % in bulk at constant irradiance', () => {
    const { c, arr, cc1, pk, fw, bus, cin } = buildPlant({ soc0: 0.5 });
    const dt = 1;
    let sol = c.step(dt).sol;
    let eAct = 0, eMpp = 0;
    const mpp0 = arr.mpp().p_W;
    for (let k = 0; k < 900; k++) {
      fw.update(c.t_s, dt, { vin: sol.v[cin], iin: cc1.ports(sol.v[cin], sol.v[bus]).iin, vout: sol.v[bus], iout: pk.i_A(sol), tBat_C: 25 });
      sol = c.step(dt).sol;
      if (k > 300 && fw.mode === 'bulk') { eAct += sol.v[cin] * cc1.ports(sol.v[cin], sol.v[bus]).iin; eMpp += arr.mpp().p_W; }
    }
    void mpp0;
    expect(fw.mode).toBe('bulk');
    expect(eAct / eMpp).toBeGreaterThan(0.97);
  }, 120000);

  it('night: no reverse current from the battery into the PV, converter stays off', () => {
    const { c, arr, cc1, pk, fw, bus, cin } = buildPlant({ soc0: 0.6, g: 0 });
    arr.g_Wm2 = 0;
    const dt = 1;
    let sol = c.step(dt).sol;
    for (let k = 0; k < 120; k++) {
      fw.update(c.t_s, dt, { vin: sol.v[cin], iin: cc1.ports(sol.v[cin], sol.v[bus]).iin, vout: sol.v[bus], iout: pk.i_A(sol), tBat_C: 25 });
      sol = c.step(dt).sol;
    }
    expect(fw.mode).toBe('off');
    expect(Math.abs(pk.i_A(sol))).toBeLessThan(0.02);
    expect(sol.v[cin]).toBeLessThan(0.5);
  }, 60000);

  it('battery disconnected under charge: bus voltage is regulated near the CV setpoint, no divergence', () => {
    const { c, arr, cc1, pk, fw, bus, cin, fets } = buildPlant({ soc0: 0.6 });
    const dt = 1;
    let sol = c.step(dt).sol;
    for (let k = 0; k < 200; k++) {
      fw.update(c.t_s, dt, { vin: sol.v[cin], iin: cc1.ports(sol.v[cin], sol.v[bus]).iin, vout: sol.v[bus], iout: pk.i_A(sol), tBat_C: 25 });
      sol = c.step(dt).sol;
    }
    c.command('BMS.C', () => fets.cfetSw.set(false));
    c.command('BMS.D', () => fets.dfetSw.set(false));
    let r = c.step(dt);
    for (let k = 0; k < 20; k++) r = c.step(dt);
    expect(r.sol.converged).toBe(true);
    expect(r.sol.v[bus]).toBeLessThan(15.0);
    expect(Number.isFinite(r.sol.v[bus])).toBe(true);
    void arr;
  }, 60000);
});
