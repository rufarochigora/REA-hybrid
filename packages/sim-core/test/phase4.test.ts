import { describe, expect, it } from 'vitest';
import { defaultDesign } from '../src/params';
import { DcSource, Switch, buildLoadPlant, type PlantOpts } from '../src/detailed';

function rig(o: PlantOpts) {
  const p = buildLoadPlant(defaultDesign(), o);
  const x = p.c.node();
  p.c.add(new DcSource('CHG', x, 0, 14.4, 0.15));
  const chg = p.c.add(new Switch('CHGsw', x, p.nodes.bus, false));
  for (const l of ['L1', 'L3', 'L4', 'L5', 'L6'] as const) p.want.add(l);
  let res = 0;
  const run = (s: number, until?: () => boolean) => { for (let k = 0; k < s && !until?.(); k++) res = Math.max(res, p.step(1).maxResidual_A); };
  const events = (who: string) => p.c.eventLog.filter((e) => e.component === who).map((e) => e.kind);
  return { p, chg, run, events, res: () => res };
}

describe('phase 4: loads, relays, manager on measured signals, LVD, brown-out', () => {
  it('sheds tier 1, 2, 3 in order, releases the right relays, then restores on charge', () => {
    const { p, chg, run, events, res } = rig({ soc0: 0.8, capacity_Ah: 2 });
    run(5);
    const on = (id: 'L4' | 'L5' | 'L6') => p.coils[id].contactClosed();
    expect([on('L4'), on('L5'), on('L6')]).toEqual([true, true, true]);
    for (const l of ['L4', 'L5'] as const) { const i = p.c.get(l).readings(p.c.solve(1)).i_A; expect(i).toBeGreaterThan(0.4); expect(i).toBeLessThan(3); }
    run(5000, () => p.mgr.tier() >= 1);
    run(2);
    expect([on('L4'), on('L5'), on('L6')]).toEqual([true, false, false]);
    run(20000, () => p.mgr.tier() >= 3);
    run(2);
    expect(on('L4')).toBe(false);
    expect(events('ESP32').filter((k) => k.startsWith('tier'))).toEqual(['tier:1', 'tier:2', 'tier:3']);
    chg.set(true);
    run(20000, () => p.mgr.tier() === 0);
    run(2);
    expect([on('L4'), on('L5'), on('L6')]).toEqual([true, true, true]);
    expect(res()).toBeLessThan(1e-9);
    expect(p.c.closure().relError).toBeLessThan(1e-6);
  }, 120000);

  it('LVD1 opens on real terminal voltage, keeps the ESP32 alive, and recloses on charge', () => {
    const { p, chg, run, events, res } = rig({ soc0: 0.06, capacity_Ah: 2, managed: false });
    run(3000, () => !p.lvd.closed);
    expect(events('LVD1')).toEqual(['opened']);
    expect(p.st.alive).toBe(true);
    chg.set(true);
    run(60);
    expect(events('LVD1')).toEqual(['opened', 'closed']);
    expect(res()).toBeLessThan(1e-9);
    expect(p.c.closure().relError).toBeLessThan(1e-6);
  }, 120000);

  it('opening S3 browns out the ESP32 and drops the relays; it reboots when power returns', () => {
    const { p, run, events } = rig({ soc0: 0.8 });
    run(5);
    p.s3.set(false);
    run(5);
    expect(p.st.alive).toBe(false);
    expect(p.coils.L5.contactClosed()).toBe(false);
    p.s3.set(true);
    run(10);
    expect(events('ESP32')).toEqual(['brownout', 'boot']);
    expect(p.coils.L5.contactClosed()).toBe(true);
  }, 60000);
});

describe('phase 4B: K4 for L3, inverter branch, PV and wind joined', () => {
  it('K4 sheds L3 at tier 3 (previously impossible)', () => {
    const { p, run } = rig({ soc0: 0.8, capacity_Ah: 2 });
    run(20000, () => p.mgr.tier() >= 3); run(2);
    expect(p.coils.L3.contactClosed()).toBe(false);
  }, 60000);
  it('inverter: draws idle + losses from the post-LVD bus, trips on overload, S4 isolates it', () => {
    const { p, run, events } = rig({ soc0: 0.8, managed: false });
    p.want.clear(); run(5);
    const i0 = p.pack.i_A(p.c.solve(1));
    p.s4.set(true); p.inv.acW = 100; run(5);
    const dI = i0 - p.pack.i_A(p.c.solve(1));
    expect(dI * 12.9).toBeGreaterThan(110); expect(dI * 12.9).toBeLessThan(135);
    p.inv.acW = 400; run(3);
    expect(events('INV')).toEqual(['on', 'overload']);
    expect(i0 - p.pack.i_A(p.c.solve(1))).toBeLessThan(0.1);
  }, 60000);
  it('full netlist: sun + wind + all loads for 10 min, KCL < 1e-9 and energy closure < 1e-6', () => {
    const { p, run } = rig({ soc0: 0.6, pv: true, wind: true });
    p.pv!.arr.g_Wm2 = 900; p.pv!.arr.tc_C = 45; p.wt!.gen.v_ms = 8;
    let maxV = 0, minV = 99, res = 0;
    for (let k = 0; k < 600; k++) { const r = p.step(1); res = Math.max(res, r.maxResidual_A); if (k > 60) { maxV = Math.max(maxV, r.sol.v[p.nodes.bus]); minV = Math.min(minV, r.sol.v[p.nodes.bus]); } }
    void run;
    expect(res).toBeLessThan(1e-9);
    expect(p.c.closure().relError).toBeLessThan(1e-6);
    expect(p.pv!.fw.mode).not.toBe('off');
    expect(p.c.get('WT1').readings(p.c.solve(1)).idc_A).toBeGreaterThan(1);
    expect(minV).toBeGreaterThan(11.5); expect(maxV).toBeLessThan(15);
  }, 120000);
});

describe('phase 4C: sensors, plausibility, OCV correction, comms loss, watchdog', () => {
  it('quantisation of the added sensors', async () => {
    const m = await import('../src/detailed');
    expect(Math.abs(m.ds18b20_C(23.3) - 23.5)).toBe(0);
    expect(Math.abs(m.ads1115Bus_V(13.2) - 13.2 * 1.002)).toBeLessThan(0.001);
    expect(Math.abs(m.anemometer_ms(8) - 8 * 1.03)).toBeLessThan(1 / (0.8 * 3) + 1e-9); // within one pulse of the calibrated value
    expect(Math.abs(m.socFromOcv(m.LFP_OCV.value(0.95)) - 0.95)).toBeLessThan(1e-6);
  });
  it('an INA226 offset (3 A phantom on Sh3) is caught by the current-balance check, and the estimate is frozen', () => {
    const { p, run, events } = rig({ soc0: 0.8, managed: false });
    p.want.clear(); run(5);
    p.ina3.offset_V = 0.0075;
    run(60);
    expect(events('ESP32')).toEqual(['sensor-fault']);
    const est = p.st.socEst; run(60);
    expect(p.st.socEst).toBe(est);
  }, 60000);
  it('rested OCV correction pulls a wrong estimate toward the truth at the steep end', () => {
    const { p, run } = rig({ soc0: 0.05, managed: false, capacity_Ah: 20 });
    p.want.clear(); p.st.socEst = 0.15; run(2000);
    expect(Math.abs(p.st.socEst - 0.05)).toBeLessThan(0.06);
  }, 60000);
  it('comms loss drops relay loads and suspends shedding; L3 keeps running', () => {
    const { p, run } = rig({ soc0: 0.8 });
    run(5); p.st.comms = true; run(3);
    expect([p.coils.L4, p.coils.L5, p.coils.L6].map((r) => r.contactClosed())).toEqual([false, false, false]);
    expect(p.coils.L3.contactClosed()).toBe(true);
  }, 60000);
  it('watchdog: a hung ESP32 holds its relays, then resets after 8 s and reboots', () => {
    const { p, run, events } = rig({ soc0: 0.8 });
    run(5); p.st.hung = true; run(6);
    expect(p.coils.L5.contactClosed()).toBe(true);
    run(3);
    expect(p.coils.L5.contactClosed()).toBe(false);
    run(6);
    expect(events('ESP32')).toEqual(['watchdog-reset', 'boot']);
    expect(p.coils.L5.contactClosed()).toBe(true);
  }, 60000);
  it('LVD1 does not reclose on voltage rebound for this load set (5 min, no charge)', () => {
    const { p, run, events } = rig({ soc0: 0.04, capacity_Ah: 2, managed: false });
    run(3000, () => !p.lvd.closed); run(300);
    expect(events('LVD1')).toEqual(['opened']);
  }, 60000);
});
