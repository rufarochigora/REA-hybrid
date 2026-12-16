import { describe, expect, it } from 'vitest';
import {
  Cc2Firmware, Circuit, DcSource, DumpLoad, Relay, Switch, Wt1Gen, cpOfLambda, cqOfLambda, defaultRotorAero, defaultWtParams,
  deriveLambdaF, rectifierCurrent, shortCircuitTorque,
} from '../src/detailed';
import { simulateBridge } from './helpers/bridge';

const P = defaultWtParams();

function rig(v: number, opts: { battery?: boolean; k0?: boolean; dump?: boolean; vBat?: number } = {}) {
  const c = new Circuit();
  const n = c.node();
  const wt = c.add(new Wt1Gen('WT1', n)); wt.v_ms = v;
  let k0: Relay | null = null, dump: DumpLoad | null = null;
  if (opts.k0) { k0 = c.add(new Relay('K0', n, 0, { normallyClosed: true })); wt.k0 = k0; k0.drive = true; }
  if (opts.dump) dump = c.add(new DumpLoad('RD', n));
  if (opts.battery !== false) c.add(new DcSource('BAT', n, 0, opts.vBat ?? 13, 0.06));
  return { c, wt, k0, dump, n };
}
const run = (c: Circuit, s: number, dt = 0.5) => { let r = c.step(dt); for (let t = dt; t < s; t += dt) r = c.step(dt); return r; };

describe('rotor aerodynamics', () => {
  const a = defaultRotorAero();
  it('Cp peaks at lambda_opt with Cp_max, runs away to zero, and the stall term keeps Cq > 0 at standstill', () => {
    expect(cpOfLambda(a, a.lambdaOpt)).toBeCloseTo(a.cpMax, 3);
    let best = 0, at = 0;
    for (let l = 0.05; l < 12; l += 0.05) { const c = cpOfLambda(a, l); if (c > best) { best = c; at = l; } }
    expect(Math.abs(at - a.lambdaOpt)).toBeLessThan(0.3);
    expect(cpOfLambda(a, a.lambdaOpt + a.wHigh + 0.5)).toBeLessThan(0.02);
    expect(cqOfLambda(a, 0)).toBeGreaterThan(0.05);
  });
});

describe('PMSG + rectifier', () => {
  it('lambda_f follows from the cut-in requirement', () => {
    const wCut = (5.5 * 3) / P.rotorR_m;
    const wE = 6 * wCut;
    const voc = ((3 * Math.sqrt(3)) / Math.PI) * wE * P.lambdaF_Wb - 2 * P.vf_V;
    expect(voc).toBeCloseTo(12.8, 6);
    expect(deriveLambdaF(wCut, 12, 12.8, 0.5)).toBeCloseTo(P.lambdaF_Wb, 12);
  });
  it('tabulated rectifier map agrees with an independent time-domain bridge simulation (max 0.1 A in 0..10 A, 1 % above 1 A)', () => {
    let worst = 0, worstRel = 0;
    for (const w of [20, 35, 50, 80, 150]) for (const v of [12, 14.4, 20, 40]) {
      const t = simulateBridge(P, w, v, 14, 1600).idc, a = rectifierCurrent(P, w, v);
      if (t <= 10) worst = Math.max(worst, Math.abs(a - t));
      if (t > 1) worstRel = Math.max(worstRel, Math.abs(a - t) / t);
    }
    expect(worst).toBeLessThan(0.1);
    expect(worstRel).toBeLessThan(0.01);
  });
  it('rectifier current is zero above the open-circuit voltage and monotone decreasing with bus voltage', () => {
    expect(rectifierCurrent(P, 40, 500)).toBe(0);
    let prev = Infinity;
    for (let v = 5; v < 40; v += 1) { const i = rectifierCurrent(P, 45, v); expect(i).toBeLessThanOrEqual(prev + 1e-9); prev = i; }
  });
  it('shorted-winding torque equals the closed form and peaks at wE = R/Ls (it does NOT keep rising with speed)', () => {
    const R = P.rs_ohm + 0.01, pp = 6;
    const wPeak = R / P.ls_H / pp;
    const tPeak = shortCircuitTorque(P, wPeak, R);
    expect(tPeak).toBeCloseTo((0.75 * pp * P.lambdaF_Wb ** 2) / P.ls_H, 9);
    expect(shortCircuitTorque(P, 2 * wPeak, R)).toBeLessThan(tPeak);
    expect(shortCircuitTorque(P, 0.5 * wPeak, R)).toBeLessThan(tPeak);
    expect(shortCircuitTorque(P, 10 * wPeak, R)).toBeLessThan(0.3 * tPeak);
  });
});

describe('emergent turbine behaviour (nothing here is a lookup curve)', () => {
  it('start-up and cut-in wind speeds are outputs: stuck at 1.5 m/s, spins at 2 m/s, charges only from ~2.3 m/s', () => {
    const r15 = rig(1.5); run(r15.c, 60);
    expect(r15.wt.stuck).toBe(true);
    const r20 = rig(2.0); run(r20.c, 60);
    expect(r20.wt.stuck).toBe(false);
    const q20 = r20.wt.readings(r20.c.solve(0.5));
    expect(q20.idc_A).toBeLessThan(0.01);
    const r30 = rig(3.0); const q30 = r30.wt.readings(run(r30.c, 120).sol);
    expect(q30.idc_A).toBeGreaterThan(0.1);
  });
  it('power at 10.5 m/s is calibrated (mechanical 100 W +/- 5 %), electrical is lower by generator + rectifier losses', () => {
    const r = rig(10.5); const q = r.wt.readings(run(r.c, 150).sol);
    expect(q.pMech_W).toBeGreaterThan(95); expect(q.pMech_W).toBeLessThan(105);
    expect(q.pRect_W).toBeLessThan(q.pMech_W);
    expect(q.pRect_W / q.pMech_W).toBeGreaterThan(0.7);
  });
  it('furling cuts power above rated wind: 16 m/s delivers far less than 10 m/s and furl angle exceeds 30 deg', () => {
    const a = rig(10); const qa = a.wt.readings(run(a.c, 150).sol);
    const b = rig(16); const qb = b.wt.readings(run(b.c, 150).sol);
    expect(qb.furl_deg).toBeGreaterThan(30);
    expect(qb.pRect_W).toBeLessThan(0.25 * qa.pRect_W);
  });
  it('energy ledger closes (< 1e-6) and KCL residual < 1e-9 A through a gust sequence', () => {
    const { c, wt } = rig(4);
    let maxRes = 0;
    for (let k = 0; k < 1200; k++) {
      wt.v_ms = 4 + 6 * Math.sin(k / 60) ** 2;
      maxRes = Math.max(maxRes, c.step(0.5).maxResidual_A);
    }
    expect(c.closure().relError).toBeLessThan(1e-6);
    expect(maxRes).toBeLessThan(1e-9);
  });
});

describe('braking and hazards', () => {
  it('SW-B short-circuit brake slows the rotor to a creep; it stops (discrete "stopped" event) only when the wind torque falls below friction', () => {
    const { c, wt } = rig(8, { battery: true });
    run(c, 90);
    const w0 = wt.omega;
    expect(w0).toBeGreaterThan(30);
    c.command('WT1', () => wt.setSwB(true));
    run(c, 90);
    // aerodynamic stall torque (Cq0 = 0.1, ASSUMED) still exceeds the shorted-generator torque at very low speed => slow creep
    expect(wt.omega).toBeLessThan(0.15 * w0);
    expect(wt.readings(c.solve(0.5)).braked).toBe(1);
    wt.v_ms = 0.8; // lull
    run(c, 60);
    expect(wt.omega).toBeLessThan(1e-6);
    expect(c.eventLog.some((e) => e.component === 'WT1' && e.kind === 'stopped')).toBe(true);
    expect(c.closure().relError).toBeLessThan(1e-6);
  });
  it('S2 open on a spinning turbine: open-circuit overspeed, rectified Voc several times battery voltage, K0 cannot brake', () => {
    const { c, wt, k0 } = rig(10, { k0: true });
    run(c, 120);
    c.command('WT1', () => wt.setS2(false));
    k0!.drive = false; // brake commanded: coil off, contact closes - but it is downstream of S2
    run(c, 120);
    expect(wt.omega).toBeGreaterThan(30);
    expect(wt.vocRect_V()).toBeGreaterThan(3 * 13);
    expect(k0!.contactClosed()).toBe(true);
    expect(wt.readings(c.solve(0.5)).braked).toBe(0);
  });
  it('K0 closed with S2 closed brakes the rotor (same shorted-winding physics)', () => {
    const { c, wt, k0 } = rig(8, { k0: true });
    run(c, 90);
    const w0 = wt.omega;
    k0!.drive = false;
    run(c, 90);
    expect(k0!.contactClosed()).toBe(true);
    expect(wt.omega).toBeLessThan(0.15 * w0);
  });
  it('relay operates/releases with its configured delays (event times from bisection)', () => {
    const c = new Circuit(); const n = c.node();
    c.add(new DcSource('V', n, 0, 13, 0.1));
    const k = c.add(new Relay('K', n, 0, { normallyClosed: false, tOperate_s: 0.01 }));
    expect(k.contactClosed()).toBe(false);
    c.step(0.005); expect(k.energised).toBe(false);
    c.step(0.0051); expect(k.energised).toBe(true);
    const ev = c.eventLog.find((e) => e.kind === 'energised')!;
    expect(ev.t_s).toBeGreaterThan(0.0099); expect(ev.t_s).toBeLessThan(0.0101);
  });
});

describe('CC2 dump regulator and fail-safe', () => {
  it('after the battery is disconnected (BMS) the PI shunt holds the bus near 14.4 V and RD stays within its 200 W rating', () => {
    const c = new Circuit(); const n = c.node(), nb = c.node();
    const wt = c.add(new Wt1Gen('WT1', n)); wt.v_ms = 9;
    const k0 = c.add(new Relay('K0', n, 0, { normallyClosed: true })); wt.k0 = k0;
    const dump = c.add(new DumpLoad('RD', n));
    const sw = c.add(new Switch('SBAT', n, nb));
    c.add(new DcSource('BAT', nb, 0, 13, 0.06));
    const fw = new Cc2Firmware(wt, k0, dump);
    let t = 0, vmax = 0, pmax = 0, v = 0;
    for (let k = 0; k < 1800; k++) {
      if (k === 600) c.command('SBAT', () => sw.set(false));
      const r = c.step(0.1); t += 0.1;
      const q = wt.readings(r.sol);
      fw.update(t, { vdc: q.vdc_V, idc: q.idc_A, vWind: wt.v_ms });
      v = q.vdc_V; if (k > 600) { vmax = Math.max(vmax, v); pmax = Math.max(pmax, dump.power_W(r.sol)); }
    }
    expect(Math.abs(v - 14.4)).toBeLessThan(1.0);
    expect(pmax).toBeLessThan(200);
    expect(vmax).toBeLessThan(18); // first-sample step when the battery drops out (no bus capacitance modelled); below the 1 s over-voltage trip delay
    expect(fw.mode).not.toBe('braked');
    expect(c.closure().relError).toBeLessThan(1e-6);
  });
  it('with no battery and no prior bus power the normally-closed K0 keeps the turbine braked (coil never energises): fail-safe by design', () => {
    const { c, wt, k0 } = rig(9, { battery: false, k0: true });
    run(c, 60);
    expect(k0!.energised).toBe(false);
    expect(wt.omega).toBeLessThan(0.2 * 2 * Math.PI * 4);
    expect(wt.readings(c.solve(0.5)).vdc_V).toBeLessThan(1);
  });
  it('wind of 15 m/s or more trips the brake, and the dump goes idle', () => {
    const { c, wt, k0, dump } = rig(16, { k0: true, dump: true });
    const fw = new Cc2Firmware(wt, k0!, dump!);
    let t = 0;
    for (let k = 0; k < 600; k++) { const r = c.step(0.1); t += 0.1; const q = wt.readings(r.sol); fw.update(t, { vdc: q.vdc_V, idc: q.idc_A, vWind: wt.v_ms }); }
    expect(fw.mode).toBe('braked');
    expect(k0!.contactClosed()).toBe(true);
    expect(dump!.duty).toBe(0);
  });
  it('fail-safe: a dead bus drops the K0 coil and closes the brake with no firmware involvement', () => {
    const c = new Circuit();
    const n = c.node();
    const wt = c.add(new Wt1Gen('WT1', n)); wt.v_ms = 8;
    const k0 = c.add(new Relay('K0', n, 0, { normallyClosed: true })); wt.k0 = k0;
    const bat = c.add(new DcSource('BAT', n, 0, 13, 0.06));
    run(c, 60);
    expect(k0.energised).toBe(true); expect(k0.contactClosed()).toBe(false);
    bat.emf_V = 0; // bus collapses
    run(c, 30);
    expect(k0.energised).toBe(false);
    expect(k0.contactClosed()).toBe(true);
  });
});
