/** Storage + load side of the netlist with ESP32 manager. All numbers ASSUMED unless they come from DesignParams. */
import type { DesignParams, LoadDef } from '../types';
import { DEFAULT_LOADS } from '../params';
import { EnergyManager } from '../management';
import { Rng } from '../prng';
import { Circuit } from './solver/circuit';
import type { Solution } from './solver/types';
import { BatteryPack, Bms, BmsFets, Cable, Cc1Converter, Cc1Firmware, Cc2Firmware, ConstantPowerLoad, DumpLoad, Fuse, PvArray, Relay, Resistor, Shunt, Switch, Wt1Gen, LFP_OCV, defaultBmsParams, defaultPackParams, defaultPvDatasheet, extractPvParams } from './components';
import { DcMotor, FAN_MOTOR_REF, PUMP_MOTOR_REF, sizeMotor } from './components/motor';
import { defaultCc1Params, defaultCc1FwParams } from './components/cc1';
import { defaultCc2FwParams } from './components/cc2';
import { defaultWtParams } from './components/wind';
import type { PvDatasheet } from './components/pv';

export type LoadId = 'L1' | 'L3' | 'L4' | 'L5' | 'L6';

/** INA226 shunt channel: offset, gain error, noise, then 2.5 uV quantisation and +/-81.92 mV clipping. */
export class Ina226 {
  private rng: Rng;
  constructor(seed: number, id: number, public offset_V = 5e-6, readonly gainErr = 0.001, readonly noise_V = 2e-6) { this.rng = Rng.stream(seed, 40 + id); }
  current_A(trueA: number, rShunt: number): number {
    const v = trueA * rShunt * (1 + this.gainErr) + this.offset_V + this.noise_V * this.rng.normal();
    return (Math.round(Math.max(-0.08192, Math.min(0.08192, v)) / 2.5e-6) * 2.5e-6) / rShunt;
  }
  bus_V(v: number): number { return Math.round(v / 1.25e-3) * 1.25e-3; }
}

/** ADS1115 (+/-4.096 V, 125 uV LSB) behind a 1:5 divider, gain error 0.2 % (ASSUMED). */
export const ads1115Bus_V = (v: number): number => Math.round((v / 5) * 1.002 / 125e-6) * 125e-6 * 5;
/** DS18B20 at 9 bit: 0.5 C resolution (conversion time 94 ms at 9 bit, 750 ms at 12 bit: ignored here). */
export const ds18b20_C = (t: number): number => Math.round(t / 0.5) * 0.5;
/** Anemometer pulse counter: whole pulses in a window, calibration constant error (ASSUMED 3 %, 0.8 pulses per m/s per s). */
export const anemometer_ms = (v: number, window_s = 3, cal = 1.03): number => Math.floor(0.8 * v * cal * window_s) / (0.8 * window_s);
/** Inverse of the monotone cell OCV curve (bisection). */
export function socFromOcv(vCell: number): number { let lo = 0, hi = 1; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (LFP_OCV.value(m) < vCell) lo = m; else hi = m; } return (lo + hi) / 2; }

export interface PlantOpts { soc0?: number; capacity_Ah?: number; managed?: boolean; seed?: number; pv?: boolean; wind?: boolean; /** anemometer height factor over hub speed (power-law shear), default 1 */ anemShear?: number }

/** Environment applied to the plant for the next step (window means from the stimulus layer). */
export interface PlantEnv { g_Wm2?: number; ta_C?: number; v_ms?: number; rho?: number }

/** Why the plant wants a short step (stepper input). cap_s = largest stable/accurate step, reason for the step statistics. */
export interface StepHint { cap_s: number; reason: string }

export function buildLoadPlant(d: DesignParams, o: PlantOpts = {}) {
  const c = new Circuit();
  const n = () => c.node();
  const bp = n(), mid = n(), bt = n(), a = n(), b = n(), bus = n(), lv = n(), lb = n(), ctl = n();
  const soc0 = o.soc0 ?? 0.8, cap = o.capacity_Ah ?? d.battery.capacityWh / d.battery.nominalV, seed = o.seed ?? 7;
  // ---- DesignParams -> plant (Phase 6b). Fuse ratings, load powers, cables, dump load, charger set-points, PV datasheet and cell resistance all
  // come from `d`; see DESIGN_MAP in ./design.ts for what is and is not an input of the detailed engine.
  const vNom = d.battery.nominalV;
  const fuseA = (id: string, dflt: number): number => { const v = d.fuses[id]; return Number.isFinite(v) && v > 0 ? v : dflt; };
  const load = (id: string): LoadDef => d.loads.find((l) => l.id === id) ?? DEFAULT_LOADS.find((l) => l.id === id)!;
  const pPos = (w: number) => Math.max(w, 0);
  const packP = { ...defaultPackParams(), soc0, capacity_Ah: cap, socSpread: 0, seed };
  packP.r0_ohm = d.battery.internalR / packP.series; // pack resistance = sum of the cell R0 (cell spread applies on top)
  const bmsP = { ...defaultBmsParams(), dsgOc_A: d.battery.maxPeakA };
  const pack = c.add(new BatteryPack('BT1', bp, 0, packP));
  const bms = new Bms(pack, new BmsFets(c, 'BMS', bp, mid, bt), bmsP);
  c.add(new Fuse('F4', bt, a, fuseA('F4', 30)));
  const s3 = c.add(new Switch('S3', a, b));
  const sh3 = c.add(new Shunt('Sh3', b, bus, 30));
  const lvd = c.add(new Switch('LVD1', bus, lv, true, 0.004));
  const sh4 = c.add(new Shunt('Sh4', lv, lb, 15));
  // control power, upstream of LVD1: DC1 (eta 0.85) feeding the ESP32 and sensors (L2)
  const dc1P_W = pPos(load('L2').powerW) / 0.85;
  c.add(new Fuse('F6', bus, ctl, fuseA('F6', 3)));
  const dc1 = c.add(new ConstantPowerLoad('DC1', ctl, 0, dc1P_W, 6));

  const fusedNode: Record<string, number> = {};
  /** The fuse that protects load `id` (LoadDef.fuse); loads naming the same fuse share it (F9: L5 and L6). */
  const fusedFor = (id: string, dflt: number): number => {
    const fid = load(id).fuse;
    if (fusedNode[fid] === undefined) { const x = n(); c.add(new Fuse(fid, lb, x, fuseA(fid, dflt))); fusedNode[fid] = x; }
    return fusedNode[fid];
  };
  const contact = (id: string, from: number) => { const x = n(); return { x, sw: c.add(new Switch(id, from, x, false, 0.02)) }; };
  const l1 = contact('SW-L1', fusedFor('L1', 5));
  const f9 = fusedFor('L5', 5);
  const k = { L3: contact('K4.c', fusedFor('L3', 5)), L4: contact('K1.c', fusedFor('L4', 3)), L5: contact('K2.c', f9), L6: contact('K3.c', fusedFor('L6', 5)) };
  c.add(new ConstantPowerLoad('L1', l1.x, 0, pPos(load('L1').powerW) / 0.88, 9));
  c.add(new ConstantPowerLoad('L3', k.L3.x, 0, pPos(load('L3').powerW) / 0.88, 7));
  // L4 fan / L5 pump: brushed DC motors sized so that each draws its rated power at the nominal bus voltage; L6 resistor R = V^2/P at the nominal voltage
  const fan = sizeMotor(load('L4').powerW, vNom, FAN_MOTOR_REF), pump = sizeMotor(load('L5').powerW, vNom, PUMP_MOTOR_REF);
  c.add(new DcMotor('L4', k.L4.x, fan.r, fan.ke, fan.k, fan.J));
  c.add(new DcMotor('L5', k.L5.x, pump.r, pump.ke, pump.k, pump.J));
  c.add(new Resistor('L6', k.L6.x, 0, (vNom * vNom) / Math.max(load('L6').powerW, 0.01), 'load'));
  const coils = { L3: c.add(new Relay('K4', ctl, 0, { normallyClosed: false })), L4: c.add(new Relay('K1', ctl, 0, { normallyClosed: false })), L5: c.add(new Relay('K2', ctl, 0, { normallyClosed: false })), L6: c.add(new Relay('K3', ctl, 0, { normallyClosed: false })) };
  for (const r of Object.values(coils)) r.drive = false;

  // inverter branch (default topology: hangs off the post-LVD load bus): F10 -> S4 -> inverter. ASSUMED: idle 10 W, loss 3 % + 0.5 %/W*1e-2 quadratic, LVC 10.5/12.5 V, overload 300 W after 1 s
  const ix = n(), iy = n();
  c.add(new Fuse('F10', lb, ix, fuseA('F10', 10)));
  const s4 = c.add(new Switch('S4', ix, iy, false));
  const inv = c.add(new ConstantPowerLoad('INV', iy, 0, 0, 8));
  const ivs = { on: false, acW: 0, lowT: 0, overT: 0, trip: '' };
  const invPin = () => (ivs.on ? 10 + ivs.acW * 1.03 + 2e-4 * ivs.acW * ivs.acW : 0);
  // PV branch: PV1 -> S1 -> F1 -> cable -> CC1 -> F2 -> Sh1 -> bus
  let pv: ReturnType<typeof pvBranch> | null = null;
  function pvBranch() {
    const pp = n(), pn = n(), s1o = n(), f1o = n(), cin = n(), co = n(), f2o = n();
    // PV datasheet points come from DesignParams; the 5-parameter model is re-extracted from them. Cells in series ~ Voc / 0.625 V (36 for the 22.5 V module), even for two substrings.
    const ds: PvDatasheet = { ...defaultPvDatasheet(), isc_A: d.pv.isc, voc_V: d.pv.voc, imp_A: d.pv.imp, vmp_V: d.pv.vmp, ns: Math.max(2, 2 * Math.round(d.pv.voc / 0.625 / 2)) };
    const arr = c.add(new PvArray('PV1', pp, pn, extractPvParams(ds)));
    c.add(new Switch('S1', pp, s1o)); c.add(new Fuse('F1', s1o, f1o, fuseA('F1', 10)));
    // ampacity ASSUMED 8 A per mm2 (20 A for the 2.5 mm2 default), cable length and section from DesignParams
    c.add(new Cable('PVcable', f1o, cin, pn, 0, d.cables.pvLenM, d.cables.pvMm2, 8 * d.cables.pvMm2));
    const cc1 = c.add(new Cc1Converter('CC1', cin, co, { ...defaultCc1Params(), ratedOut_A: d.cc1.ratedA }));
    c.add(new Fuse('F2', co, f2o, fuseA('F2', 15))); const sh1 = c.add(new Shunt('Sh1', f2o, bus, 15));
    const fwP = { ...defaultCc1FwParams(), vabs_V: d.cc1.absorbV, vfloat_V: d.cc1.floatV, chargeMaxA: d.cc1.ratedA };
    return { arr, cc1, fw: new Cc1Firmware(cc1, fwP), cin, co, sh1 };
  }
  if (o.pv) pv = pvBranch();
  // wind branch: WT1 -> rectifier/CC2 node (K0, RD) -> F3 -> Sh2 -> bus
  let wt: { gen: Wt1Gen; fw: Cc2Firmware; w: number; sh2: Shunt } | null = null;
  if (o.wind) {
    const w = n(), f3o = n();
    // turbine: rotor radius, cut-in speed (sets the PMSG flux linkage) and the cable (copper 0.0172 ohm mm2/m at 20 C, length and section from DesignParams)
    const wp = { ...defaultWtParams(1.02, d.wind.rotorDiaM / 2, d.wind.cutIn), rCable_ohm: (0.0172 * d.cables.turbineLenM) / d.cables.turbineMm2 };
    const gen = c.add(new Wt1Gen('WT1', w, wp));
    const k0 = c.add(new Relay('K0', w, 0, { normallyClosed: true })); gen.k0 = k0;
    const rd = c.add(new DumpLoad('RD', w, d.wind.dumpOhm, d.wind.dumpRatingW));
    c.add(new Fuse('F3', w, f3o, fuseA('F3', 15))); const sh2 = c.add(new Shunt('Sh2', f3o, bus, 15));
    const fp = { ...defaultCc2FwParams(), iLimit_A: d.wind.maxChargeA, vTripWind_ms: d.wind.brakeTripSpeed, vReleaseWind_ms: d.wind.brakeTripSpeed - 3 };
    wt = { gen, fw: new Cc2Firmware(gen, k0, rd, fp), w, sh2 };
  }

  const mgr = new EnergyManager();
  const ctlAllow_A = dc1P_W / vNom + 0.012; // control-power allowance in the current-balance plausibility check (0.15 A for the default 1.5 W)
  const ina3 = new Ina226(seed, 3), ina4 = new Ina226(seed, 4);
  const st = { hung: false, hungT: 0, comms: false, sensorFault: false, plausT: 0, restT: 0, tMeas_C: 25, windMeas_ms: 0, vAds: 0, alive: true, boot_s: 0, socEst: soc0, resync_s: 0, lvdTimer_s: 0, vMeas: 0, iBat: 0, iLoad: 0 };
  let sol: Solution | null = null;
  /** Loads the user or schedule has switched on. */
  const want = new Set<LoadId>();

  function step(dt: number) {
    // commands for this interval use the previous solution (one-sample latency)
    l1.sw.set(want.has('L1'));
    for (const id of ['L3', 'L4', 'L5', 'L6'] as const) {
      const shedTier = d.loads.find((l) => l.id === id)!.shedTier;
      const shed = (o.managed ?? true) && !st.comms && mgr.tier() >= shedTier;
      const commsCut = st.comms && id !== 'L3'; // v1 behaviour: relay loads drop on comms loss (L3 had no relay in v1, K4 holds)
      if (!st.hung) coils[id].drive = st.alive && want.has(id) && !shed && !commsCut;
      k[id].sw.set(coils[id].contactClosed());
    }
    const r = c.step(dt);
    sol = r.sol;
    bms.update(c, sol, dt);
    const log = (component: string, kind: string) => c.eventLog.push({ t_s: c.t_s, component, kind });

    // LVD1: hardware comparator, independent of the ESP32, 2 s delay both ways
    const vBus = sol.v[bus];
    const flip = lvd.closed ? vBus <= d.battery.lvdOpenV : vBus >= d.battery.lvdCloseV;
    st.lvdTimer_s = flip ? st.lvdTimer_s + dt : 0;
    if (st.lvdTimer_s >= 2) { lvd.set(!lvd.closed); st.lvdTimer_s = 0; log('LVD1', lvd.closed ? 'closed' : 'opened'); }

    if (pv) pv.fw.update(c.t_s, dt, { vin: sol.v[pv.cin], iin: pv.cc1.ports(sol.v[pv.cin], vBus).iin, vout: vBus, iout: pack.i_A(sol), tBat_C: pack.t_C, ioutStage: pv.cc1.ports(sol.v[pv.cin], vBus).iout });
    if (wt) c.eventLog.push(...wt.fw.update(c.t_s, { vdc: sol.v[wt.w], idc: wt.gen.readings(sol).idc_A, vWind: wt.gen.v_ms }));
    // inverter protection: LVC with hysteresis, overload trip, switched by S4 (manual)
    if (!s4.closed) ivs.on = false;
    else if (!ivs.on && !ivs.trip && vBus >= 12.5) { ivs.on = true; log('INV', 'on'); }
    if (ivs.on) {
      ivs.lowT = vBus < 10.5 ? ivs.lowT + dt : 0; ivs.overT = ivs.acW > 300 ? ivs.overT + dt : 0;
      if (ivs.lowT >= 2) { ivs.on = false; log('INV', 'lvc'); }
      if (ivs.overT >= 1) { ivs.on = false; ivs.trip = 'overload'; log('INV', 'overload'); }
    }
    inv.p_W = invPin();
    // ESP32: brown-out below 6.5 V at DC1 input, reboot after 2 s above 7.5 V
    const vCtl = sol.v[ctl];
    if (st.alive && vCtl < 6.5) { st.alive = false; st.boot_s = 0; log('ESP32', 'brownout'); }
    else if (!st.alive) {
      st.boot_s = vCtl > 7.5 ? st.boot_s + dt : 0;
      if (st.boot_s >= 2) { st.alive = true; log('ESP32', 'boot'); }
    }
    dc1.p_W = st.alive ? dc1P_W : 0.05;
    if (!st.alive) return r;

    if (st.hung) { // firmware lock-up: outputs hold, nothing is measured or decided until the watchdog (8 s) resets the MCU
      st.hungT += dt;
      if (st.hungT >= 8) { st.hung = false; st.alive = false; st.boot_s = 0; log('ESP32', 'watchdog-reset'); }
      return r;
    }
    // measurement chain: the manager sees only these (positive current = discharge)
    st.vMeas = ina3.bus_V(vBus);
    st.iBat = ina3.current_A(sh3.readings(sol).i_A, sh3.r_ohm);
    st.iLoad = ina4.current_A(sh4.readings(sol).i_A, sh4.r_ohm);
    if (!st.sensorFault) st.socEst = Math.min(1, Math.max(0, st.socEst - ((st.iBat < 0 ? 0.99 : 1) * st.iBat * dt) / (3600 * cap)));
    st.resync_s = st.vMeas >= d.cc1.absorbV - 0.2 && Math.abs(st.iBat) < 0.5 ? st.resync_s + dt : 0;
    if (st.resync_s >= d.management.resyncMin * 60) { st.socEst = 1; st.resync_s = 0; }
    st.vAds = ads1115Bus_V(vBus);
    st.tMeas_C = ds18b20_C(pack.t_C);
    if (wt) st.windMeas_ms = anemometer_ms(wt.gen.v_ms * (o.anemShear ?? 1));
    // plausibility: INA226 vs ADS1115 bus voltage, and the bus current balance from Sh1..Sh4 (0.15 A allowance for control power)
    const iPv = pv ? ina3.current_A(pv.sh1.readings(sol).i_A, pv.sh1.r_ohm) : 0, iWd = wt ? ina3.current_A(wt.sh2.readings(sol).i_A, wt.sh2.r_ohm) : 0;
    const bad = Math.abs(st.vMeas - st.vAds) > 0.3 || Math.abs(st.iBat + iPv + iWd - st.iLoad - ctlAllow_A) > 0.8;
    st.plausT = bad ? st.plausT + dt : 0;
    if (!st.sensorFault && st.plausT >= 30) { st.sensorFault = true; log('ESP32', 'sensor-fault'); }
    // rested OCV correction, only where the curve is steep (outside 15..90 %); skipped while the estimate is flagged
    st.restT = Math.abs(st.iBat) < 0.3 ? st.restT + dt : 0;
    if (st.restT >= 900 && !st.sensorFault) {
      const so = socFromOcv(st.vMeas / 4);
      if (so < 0.15 || so > 0.9) st.socEst += 0.5 * (so - st.socEst);
      st.restT = 0;
    }
    if ((o.managed ?? true) && !st.comms) {
      const before = mgr.tier();
      const m = mgr.update(st.socEst, st.vMeas, c.t_s / 60, d);
      if (m.tier !== before) log('ESP32', `tier:${m.tier}`);
    }
    return r;
  }
  // Alternative Newton starting points for the PV input group: when the previous solution sits on the converter's input-regulation cliff
  // (Vin = Vref) and the output limit makes the demand a flat plateau, the true solution is a few volts higher on the PV knee.
  if (pv) {
    const cinIdx = pv.cin - 1;
    c.guessHooks.push((x, k) => {
      const offs = [0.03, 0.5, 1.5, 3, 5, 7];
      if (k >= offs.length) return false;
      const v0 = x[cinIdx], target = Math.min(pv.cc1.vref_V + offs[k], 22.4);
      for (let i = 0; i < c.nNodes - 1; i++) if (Math.abs(x[i] - v0) < 0.3 && x[i] > 5) x[i] += target - v0;
      return true;
    });
  }
  /** Apply the environment for the next step. Ambient goes to every component that has a thermal node. */
  function setEnv(e: PlantEnv) {
    if (e.ta_C !== undefined) for (const comp of c.comps) if ('ta_C' in comp) (comp as unknown as { ta_C: number }).ta_C = e.ta_C;
    if (pv && e.g_Wm2 !== undefined) pv.arr.g_Wm2 = e.g_Wm2;
    if (wt) { if (e.v_ms !== undefined) wt.gen.v_ms = e.v_ms; if (e.rho !== undefined) wt.gen.p.rho = e.rho; }
  }

  /**
   * Largest step the present state allows. Rules (each one is a physical reason, not a tuning knob):
   *  - any running protection / hardware delay timer (LVD 2 s, inverter 1-2 s, BMS delays, brown-out boot) keeps the step <= 1 s;
   *  - the bus within 0.3 V of an LVD threshold keeps it <= 1 s;
   *  - CC2 regulating or dumping: <= 0.5 s while the bus is more than 0.15 V from the set-point, <= 5 s once settled (the PI integrator step is clamped to 0.25 s, so the loop is stable at any plant step; coarse steps only slow it);
   *  - CC1 in start-up or counting its start delay: <= 1 s / 5 s; P&O tracking: its sample period (1 s) until settled, then `pnoSettled_s`.
   */
  function stepHint(pnoSettled_s = 2): StepHint {
    if (!st.alive || st.hung) return { cap_s: 1, reason: 'esp32-down' };
    if (st.lvdTimer_s > 0 || st.boot_s > 0 || ivs.lowT > 0 || ivs.overT > 0 || bms.busy) return { cap_s: 1, reason: 'timer' };
    if (ivs.on && ivs.acW > 250) return { cap_s: 1, reason: 'inverter-overload-risk' };
    const vb = sol ? sol.v[bus] : 13;
    if (Math.abs(vb - (lvd.closed ? d.battery.lvdOpenV : d.battery.lvdCloseV)) < 0.3) return { cap_s: 1, reason: 'lvd-threshold' };
    if (wt && (wt.fw.mode === 'regulating' || wt.fw.mode === 'dumping')) return Math.abs(vb - wt.fw.p.vSet_V) < 0.15 ? { cap_s: 5, reason: 'cc2-settled' } : { cap_s: 0.5, reason: 'cc2-regulating' };
    if (pv) {
      const m = pv.fw.mode;
      if (m === 'startup') return { cap_s: 1, reason: 'cc1-startup' };
      if (m === 'off') { if (pv.fw.startCounting) return { cap_s: 5, reason: 'cc1-start-delay' }; }
      else if (pv.fw.tracking) return { cap_s: pv.fw.settled ? pnoSettled_s : pv.fw.p.sample_s, reason: pv.fw.settled ? 'pno-settled' : 'pno-tracking' };
    }
    return { cap_s: Infinity, reason: 'free' };
  }
  /** Fuse protecting each load (from DesignParams): loads that name the same fuse share it. */
  const fuseOf: Record<LoadId, string> = { L1: load('L1').fuse, L3: load('L3').fuse, L4: load('L4').fuse, L5: load('L5').fuse, L6: load('L6').fuse };
  return { fuseOf, setEnv, stepHint, ina3, c, pack, bms, s3, s4, inv: ivs, invLoad: inv, pv, wt, lvd, coils, mgr, want, st, nodes: { bp, bt, a, bus, lv, lb, ctl, fused: fusedNode, pvIn: pv?.cin ?? 0, pvOut: pv?.co ?? 0, wind: wt?.w ?? 0 }, step };
}
