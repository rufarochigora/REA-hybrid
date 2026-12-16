/**
 * Phase 6 fault catalogue (brief Section 6). Each case builds a plant, injects one fault and checks the response.
 * `outcome` is the engineering verdict and is independent of pass/fail: a check can PASS because it reproduces a HAZARD.
 *   protected     = a protection or control function removes the danger
 *   degraded-safe = performance or service is lost, nothing is endangered
 *   hazard        = nothing in the modelled design removes the danger
 */
import { defaultParams } from '../params';
import { injectFault, type FaultNode, type Plant } from './faults';
import { buildLoadPlant, type PlantOpts } from './plant';
import { surgeResponse, defaultSurge } from './surge';
import type { Solution } from './solver/types';

export type Outcome = 'protected' | 'degraded-safe' | 'hazard';
export interface Check { label: string; pass: boolean; observed: string }
export interface FaultCase { id: string; title: string; expected: string; outcome: Outcome; run: () => Check[] }

const f2 = (x: number): string => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(2));
const ok = (label: string, pass: boolean, observed: string | number): Check => ({ label, pass, observed: typeof observed === 'number' ? f2(observed) : observed });

interface Rig { p: Plant; sol: () => Solution; run: (s: number, dt?: number, each?: () => void) => void; bad: () => number; vBus: () => number; iBat: () => number; i: (id: string) => number; blown: () => string[]; logged: (component: string, kind: string) => boolean }

/** Sunny (900 W/m2) and windy (7 m/s) plant with the essential loads plus fan on, already settled for `warm_s`. */
function rig(o: PlantOpts & { loads?: ('L1' | 'L3' | 'L4' | 'L5' | 'L6')[]; warm_s?: number; g?: number; v?: number } = {}): Rig {
  const d = defaultParams().design;
  const p = buildLoadPlant(d, { soc0: 0.7, ...o });
  p.setEnv({ g_Wm2: o.g ?? 900, v_ms: o.v ?? 7, ta_C: 25 });
  for (const l of o.loads ?? ['L1', 'L3', 'L4']) p.want.add(l);
  let sol: Solution; let nonconv = 0;
  const run = (s: number, dt = 1, each?: () => void) => {
    const n = Math.max(1, Math.round(s / dt));
    for (let k = 0; k < n; k++) { const r = p.step(dt); sol = r.sol; if (r.flags.includes('nonconverged') || r.flags.includes('event-storm')) nonconv++; each?.(); }
  };
  run(o.warm_s ?? 60);
  return {
    p, run, sol: () => sol, bad: () => nonconv, vBus: () => sol.v[p.nodes.bus], iBat: () => p.pack.i_A(sol),
    i: (id) => (p.c.get(id).readings(sol) as { i_A: number }).i_A,
    blown: () => p.c.comps.filter((c) => (c as unknown as { state?: string }).state === 'blown').map((c) => c.id),
    logged: (component, kind) => p.c.eventLog.some((e) => e.component === component && e.kind === kind),
  };
}

/** Time until battery current stays below 2 A (or all sources are cut), s. Fine steps of 0.1 ms for 60 ms, then 10 ms. */
function shortCircuit(node: FaultNode, expectBlown: string[], opts: PlantOpts = {}): Check[] {
  const r = rig({ soc0: 0.8, ...opts });
  injectFault(r.p, { kind: 'short', node });
  let t = 0, tClear = NaN, peak = 0;
  const watch = (dt: number) => () => { t += dt; const i = Math.abs(r.iBat()); peak = Math.max(peak, i); if (Number.isNaN(tClear) && i < 2 && t > dt * 1.5) tClear = t; };
  r.run(0.06, 1e-4, watch(1e-4));
  r.run(2, 0.01, watch(0.01));
  const trips = r.p.bms.flags.has('short');
  const acted = [...r.blown(), ...(trips ? ['BMS'] : [])];
  return [
    ok('solver converged', r.bad() === 0, r.bad()),
    ok('battery current interrupted within 100 ms', tClear <= 0.1, Number.isNaN(tClear) ? 'never' : `${(tClear * 1000).toFixed(1)} ms, peak ${f2(peak)} A`),
    ok(`cleared by ${expectBlown.join(' + ')}`, expectBlown.every((x) => acted.includes(x)) && acted.length === expectBlown.length, acted.join(', ') || 'nothing'),
  ];
}

const shortCase = (node: FaultNode, by: string[]): FaultCase => ({
  id: `short-${node}`, title: `Bolted short circuit at ${node}`,
  expected: `${by.join(' + ')} interrupts the battery current. Plant wiring resistance is not in this netlist, so currents are upper bounds (see coordination report).`,
  outcome: 'protected', run: () => shortCircuit(node, by),
});

export const FAULT_CASES: FaultCase[] = [
  // With no wiring resistance the BMS (300 us) beats every fuse that carries battery current: selectivity is lost.
  ...(['BT1-terminal', 'F4-load-side', 'BB1', 'load-bus', 'L1', 'L3', 'L4', 'F9-L5-L6'] as FaultNode[]).map((n) => shortCase(n, ['BMS'])),
  shortCase('control', ['BMS']),
  {
    id: 'short-pv-input', title: 'Short circuit across the CC1 PV input', outcome: 'degraded-safe',
    expected: 'PV current is self-limited to about Isc; F1 (10 A) does not blow; the battery does not feed the fault.',
    run: () => {
      const r = rig({ pv: true, loads: ['L1'] }); injectFault(r.p, { kind: 'short', node: 'PV-input' }); r.run(120);
      const i = r.i('S1');
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('fault current below 7 A', i < 7, i), ok('F1 intact', !r.blown().includes('F1'), r.blown().join() || 'intact'), ok('battery does not feed it', r.iBat() > -3, r.iBat())];
    },
  },
  {
    id: 'short-wind-dc', title: 'Short circuit on the wind-controller DC node', outcome: 'protected',
    expected: 'The battery back-feeds through F3 and the BMS or F3 interrupts; the rotor is left braked by the short.',
    run: () => [...shortCircuit('wind-DC', ['BMS'], { wind: true })],
  },
  {
    id: 'battery-open-pv', title: 'Battery isolator S3 opened while CC1 is charging', outcome: 'degraded-safe',
    expected: 'CC1 constant-voltage limit holds the bus below 14.6 V. Switching transient is not modelled (no output capacitor).',
    run: () => {
      const r = rig({ pv: true }); let vmax = 0; injectFault(r.p, { kind: 'batteryOpen' }); r.run(120, 1, () => { vmax = Math.max(vmax, r.vBus()); });
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('bus stays <= 14.6 V', vmax <= 14.6, vmax), ok('loads still powered', r.vBus() > 11.8, r.vBus())];
    },
  },
  {
    id: 'battery-open-wind', title: 'Battery isolator S3 opened with the turbine charging', outcome: 'degraded-safe',
    expected: 'CC2 dump regulation, or K0 braking on over-voltage, keeps the bus below 16.5 V.',
    run: () => {
      const r = rig({ wind: true, v: 9 }); let vmax = 0; injectFault(r.p, { kind: 'batteryOpen' }); r.run(120, 0.1, () => { vmax = Math.max(vmax, r.vBus()); });
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('bus stays <= 16.5 V', vmax <= 16.5, vmax)];
    },
  },
  {
    id: 'turbine-open-circuit', title: 'S2 opened on a spinning turbine (overspeed)', outcome: 'hazard',
    expected: 'Rotor unloads, speeds up, and open-circuit rectified voltage exceeds twice battery voltage. K0 sits behind S2 and cannot brake; only SW-B can. Fit a brake-before-isolate interlock.',
    run: () => {
      const r = rig({ wind: true, v: 9 }); const w = r.p.wt!.gen; const rpm0 = w.omega; injectFault(r.p, { kind: 'windOpen' }); r.run(60, 0.1);
      const rpm1 = w.omega, voc = w.vocRect_V(); w.setSwB(true); r.run(30, 0.1);
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('rotor speeds up', rpm1 > 1.3 * rpm0, `x${f2(rpm1 / rpm0)}`), ok('open-circuit voltage > 2 x 13 V', voc > 26, voc), ok('SW-B still brakes it', w.omega < 0.5 * rpm1, `x${f2(w.omega / rpm1)}`)];
    },
  },
  {
    id: 'bms-cfet-open', title: 'BMS charge MOSFET opens under charge (weak, full cell with doubled resistance reaches over-voltage)', outcome: 'protected',
    expected: 'BMS opens the C-FET; charge current stops; the sources regulate the bus below 16 V; discharge stays available.',
    run: () => {
      const r = rig({ pv: true, soc0: 0.9 }); r.p.pack.cells[0].soc = 1; r.p.pack.cells[0].r0 *= 2; /* Phase 6b: with the fan now drawing its rated 12 W the earlier 'full cell' alone sat 3 mV under the 3.65 V trip, so the case depended on 0.2 A of load; the weak cell is now an aged one (2 x R0) */ let vmax = 0; r.run(60, 0.5, () => { vmax = Math.max(vmax, r.vBus()); });
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('BMS over-voltage trip', r.p.bms.flags.has('ov') || r.logged('BMS', 'trip'), [...r.p.bms.flags].join() || 'recovered'), ok('charge stopped', r.iBat() < 0.1, r.iBat()), ok('bus <= 16 V', vmax <= 16, vmax)];
    },
  },
  {
    id: 'battery-reverse', title: 'Battery connected with reversed polarity', outcome: 'protected',
    expected: 'Bus-side diodes are forward biased; the BMS short-circuit trip (or F4) interrupts within 10 ms.',
    run: () => {
      const r = rig({ loads: [] }); injectFault(r.p, { kind: 'batteryReverse' }); let t = 0, tc = NaN; r.run(0.05, 1e-4, () => { t += 1e-4; if (Number.isNaN(tc) && Math.abs(r.iBat()) < 2) tc = t; });
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('interrupted within 10 ms', tc <= 0.01, `${(tc * 1000).toFixed(1)} ms`)];
    },
  },
  {
    id: 'high-resistance-joint', title: 'High-resistance joint (0.1 ohm) at the battery isolator', outcome: 'hazard',
    expected: 'No protection device reacts, because the current is normal. Heat in the joint exceeds 1 W and the bus sags.',
    run: () => {
      const r = rig({ loads: ['L1', 'L3', 'L4', 'L5'] }); const v0 = r.vBus(); injectFault(r.p, { kind: 'highResistance', device: 'S3', r_ohm: 0.1 }); r.run(600);
      const i = r.i('S3'), P = i * i * 0.101;
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('joint dissipates > 1 W', P > 1, P), ok('no fuse or BMS action', r.blown().length === 0 && r.p.bms.flags.size === 0, r.blown().join() || 'none'), ok('bus sags >= 0.2 V', v0 - r.vBus() >= 0.2, v0 - r.vBus())];
    },
  },
  {
    id: 'ground-fault', title: 'Positive rail to bonded frame through 2 ohm', outcome: 'hazard',
    expected: 'About 6 A flows, below every fuse rating. Only the manager current-balance check can notice (negative-rail faults cannot be modelled: single return node).',
    run: () => {
      const r = rig({}); injectFault(r.p, { kind: 'groundFault' }); r.run(120);
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('no fuse blows', r.blown().length === 0, r.blown().join() || 'none'), ok('manager flags a sensor/current-balance fault', r.p.st.sensorFault, String(r.p.st.sensorFault))];
    },
  },
  {
    id: 'pv-shade', title: 'Partial shading of one PV substring (80 %)', outcome: 'degraded-safe',
    expected: 'Bypass diode conducts, the P-V curve has two maxima, power falls. The bypassed substring is the hotspot-risk indicator.',
    run: () => {
      const r = rig({ pv: true }); r.run(120); const a = r.p.pv!.arr; const p0 = r.p.pv!.cc1.readings(r.sol()).pin_W; injectFault(r.p, { kind: 'pvShade', fraction: 0.8 }); r.run(180);
      const p1 = r.p.pv!.cc1.readings(r.sol()).pin_W, m = a.mpp();
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('two local maxima', m.localMaxima === 2, m.localMaxima), ok('input power falls by > 20 %', p1 < 0.8 * p0, `${f2(p0)} -> ${f2(p1)} W`), ok('tracking ratio reported', p1 / m.p_W <= 1.001, p1 / m.p_W)];
    },
  },
  {
    id: 'pv-soiling', title: 'Soiling ramp from clean to 30 % loss', outcome: 'degraded-safe',
    expected: 'Available MPP power falls monotonically, roughly in proportion to the soiling factor.',
    run: () => {
      const r = rig({ pv: true }); const a = r.p.pv!.arr; const P: number[] = [];
      for (const s of [1, 0.9, 0.8, 0.7]) { injectFault(r.p, { kind: 'soiling', factor: s }); r.run(30); P.push(a.mpp().p_W); }
      return [ok('monotonic', P.every((x, k) => k === 0 || x < P[k - 1]), P.map(f2).join(' > ')), ok('about proportional at 0.7', Math.abs(P[3] / P[0] - 0.7) < 0.06, P[3] / P[0])];
    },
  },
  {
    id: 'cc1-stuck-on', title: 'CC1 high-side MOSFET shorted (PV tied to the bus)', outcome: 'hazard',
    expected: 'Charging is uncontrolled. The BMS opens the C-FET on over-voltage, after which the loads see the PV voltage (> 15 V). No device protects the loads.',
    run: () => {
      const r = rig({ pv: true, soc0: 0.98, loads: ['L1'], g: 1000 }); injectFault(r.p, { kind: 'cc1StuckOn' }); let vmax = 0; r.run(1800, 1, () => { vmax = Math.max(vmax, r.vBus()); });
      return [ok('solver converged', r.bad() === 0, r.bad()), ok('BMS trips on over-voltage', r.logged('BMS', 'trip'), r.logged('BMS', 'trip') ? 'tripped' : 'no trip'), ok('bus exceeds 15 V on the loads', vmax > 15, vmax)];
    },
  },
  {
    id: 'cc1-stuck-off', title: 'CC1 dead', outcome: 'degraded-safe', expected: 'No PV power; battery carries the load.',
    run: () => { const r = rig({ pv: true }); injectFault(r.p, { kind: 'cc1StuckOff' }); r.run(60); return [ok('solver converged', r.bad() === 0, r.bad()), ok('no PV input current', Math.abs(r.i('Sh1')) < 0.05, r.i('Sh1')), ok('battery discharging', r.iBat() < 0, r.iBat())]; },
  },
  {
    id: 'cc1-mppt-lost', title: 'MPPT lost (reference stuck near Voc)', outcome: 'degraded-safe', expected: 'Harvest drops well below the maximum power point.',
    run: () => { const r = rig({ pv: true }); r.run(120); injectFault(r.p, { kind: 'cc1MpptLost' }); r.run(60); const x = r.p.pv!.cc1.readings(r.sol()).pin_W / r.p.pv!.arr.mpp().p_W; return [ok('solver converged', r.bad() === 0, r.bad()), ok('tracking ratio < 0.8', x < 0.8, x)]; },
  },
  {
    id: 'cc2-stuck-on', title: 'CC2 dump stuck on', outcome: 'degraded-safe', expected: 'RD drains the battery at about 8-9 A; F3 does not blow; RD stays inside its 200 W rating.',
    run: () => { const r = rig({ wind: true, v: 3 }); injectFault(r.p, { kind: 'cc2StuckOn' }); r.run(120, 0.5); const P = r.p.c.get('RD').readings(r.sol()).p_W; return [ok('solver converged', r.bad() === 0, r.bad()), ok('dump power 80-200 W', P > 80 && P < 200, P), ok('battery drains', r.iBat() < -5, r.iBat()), ok('F3 intact', !r.blown().includes('F3'), 'checked')]; },
  },
  {
    id: 'cc2-stuck-off', title: 'CC2 regulator dead with a nearly full battery', outcome: 'protected', expected: 'Bus rises; the BMS over-voltage trip stops the charge.',
    run: () => { const r = rig({ wind: true, v: 9, soc0: 0.985, loads: [], warm_s: 5 }); injectFault(r.p, { kind: 'cc2StuckOff' }); r.run(1800, 0.5); return [ok('solver converged', r.bad() === 0, r.bad()), ok('BMS over-voltage trip', r.logged('BMS', 'trip'), r.logged('BMS', 'trip') ? 'tripped' : 'no trip')]; },
  },
  {
    id: 'ina-failure', title: 'Sh3 INA226 offset of +3 A', outcome: 'protected', expected: 'Current-balance plausibility check flags the sensor within 60 s and freezes the SoC integrator.',
    run: () => { const r = rig({}); injectFault(r.p, { kind: 'inaOffset', channel: 3, amps: 3 }); r.run(60); const s = r.p.st.socEst; r.run(60); return [ok('sensor fault flagged', r.p.st.sensorFault, String(r.p.st.sensorFault)), ok('SoC estimate frozen', r.p.st.socEst === s, r.p.st.socEst - s)]; },
  },
  {
    id: 'esp32-lockup', title: 'ESP32 firmware lock-up', outcome: 'protected', expected: 'Watchdog resets after 8 s; the manager reboots; protection is unaffected.',
    run: () => { const r = rig({}); injectFault(r.p, { kind: 'espHang' }); r.run(15); return [ok('watchdog reset', r.logged('ESP32', 'watchdog-reset'), 'log'), ok('rebooted', r.p.st.alive && !r.p.st.hung, String(r.p.st.alive))]; },
  },
  {
    id: 'relay-welded', title: 'K1 (fan) contact welded', outcome: 'degraded-safe', expected: 'At low SoC the manager commands a shed but the fan keeps running. Nothing detects it.',
    run: () => { const r = rig({ soc0: 0.3 }); const before = r.p.mgr.tier(); injectFault(r.p, { kind: 'relayWelded', load: 'L4' }); r.run(30); const i = (r.p.c.get('K1.c').readings(r.sol()) as { i_A: number }).i_A; return [ok('shed tier >= 2 is active', before >= 2, before), ok('fan still draws current', i > 0.3, i), ok('not detected', !r.p.st.sensorFault, 'no flag')]; },
  },
  {
    id: 'relay-stuck-open', title: 'K1 (fan) contact stuck open', outcome: 'degraded-safe', expected: 'Fan never runs.',
    run: () => { const r = rig({}); injectFault(r.p, { kind: 'relayStuckOpen', load: 'L4' }); r.run(30); const i = (r.p.c.get('K1.c').readings(r.sol()) as { i_A: number }).i_A; return [ok('no fan current', Math.abs(i) < 0.01, i)]; },
  },
  {
    id: 'lvd-failure', title: 'LVD1 stuck closed with an empty battery', outcome: 'protected', expected: 'The BMS under-voltage cut-off is the backstop.',
    run: () => { const r = rig({ soc0: 0.06, capacity_Ah: 1, managed: false, loads: ['L1', 'L3', 'L4', 'L5'], warm_s: 2 }); injectFault(r.p, { kind: 'lvdStuckClosed' }); r.run(900); return [ok('solver converged', r.bad() === 0, r.bad()), ok('BMS under-voltage trip', r.logged('BMS', 'trip') && !r.p.bms.dischargeOn, [...r.p.bms.flags].join())]; },
  },
  {
    id: 'battery-over-temp', title: 'Battery at 70 degC', outcome: 'protected', expected: 'Charge and discharge are both cut.',
    run: () => { const r = rig({ pv: true }); injectFault(r.p, { kind: 'batteryTemp', t_C: 70 }); r.run(10); return [ok('C-FET open', !r.p.bms.chargeOn, String(r.p.bms.chargeOn)), ok('D-FET open', !r.p.bms.dischargeOn, String(r.p.bms.dischargeOn))]; },
  },
  {
    id: 'battery-sub-zero', title: 'Charging at -5 degC', outcome: 'protected', expected: 'Charge inhibited; discharge still allowed.',
    run: () => { const r = rig({ pv: true }); injectFault(r.p, { kind: 'batteryTemp', t_C: -5 }); let max = 0; r.run(10); r.run(60, 1, () => { max = Math.max(max, r.iBat()); }); return [ok('no charge current', max < 0.1, max), ok('discharge allowed', r.p.bms.dischargeOn && r.vBus() > 11.8, r.vBus())]; },
  },
  {
    id: 'turbine-friction', title: 'Bearing friction x4 (wear or icing drag)', outcome: 'degraded-safe', expected: 'Delivered power falls. Speed barely changes because direct battery coupling pins the rotor speed. Aerodynamic icing of the blades is not modelled.',
    run: () => { const r = rig({ wind: true, v: 7 }); const w = r.p.wt!.gen; r.run(120, 0.5); const P = () => w.readings(r.sol()).pRect_W; const p0 = P(); injectFault(r.p, { kind: 'bearing', factor: 4 }); r.run(120, 0.5); return [ok('solver converged', r.bad() === 0, r.bad()), ok('delivered power falls by > 5 %', P() < 0.95 * p0, `${f2(p0)} -> ${f2(P())} W`)]; },
  },
  ...(['PV', 'wind'] as const).flatMap((line): FaultCase[] => [false, true].map((spd) => ({
    id: `surge-${line.toLowerCase()}-${spd ? 'spd' : 'no-spd'}`, title: `Lightning surge on the ${line} line ${spd ? 'with' : 'without'} SPD`,
    expected: spd ? 'SPD clamps below the port withstand and survives.' : 'Controller input port is over-stressed.', outcome: spd ? 'protected' : 'hazard',
    run: () => { const x = surgeResponse(defaultSurge(spd)); return [ok(spd ? 'port survives' : 'port damaged', x.portDamaged === !spd, x.vPort_V), ...(spd ? [ok('SPD within rating', !x.spdDamaged, `${f2(x.iSpd_A)} A, ${f2(x.eSpd_J)} J`)] : [])]; },
  }))),
];

export interface FaultReport { id: string; title: string; expected: string; outcome: Outcome; pass: boolean; checks: Check[] }
export function runFaultCase(c: FaultCase): FaultReport {
  let checks: Check[];
  try { checks = c.run(); } catch (e) { checks = [{ label: 'case ran', pass: false, observed: String(e) }]; }
  return { id: c.id, title: c.title, expected: c.expected, outcome: c.outcome, pass: checks.every((x) => x.pass), checks };
}
