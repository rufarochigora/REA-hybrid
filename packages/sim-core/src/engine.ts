import { chargeCurrentFor, dischargeCurrentFor, ocvAt } from './battery';
import { EnergyManager } from './management';
import { cloneParams } from './params';
import { pvPower } from './solar';
import { buildTurbine, type TurbineModel } from './turbines';
import { generateWeather, weatherAt, type Weather } from './weather';
import {
  DISCLAIMER, type Controls, type FaultType, type LoadDef, type LoadState, type RunResult, type Series,
  type SimParams, type StepRecord, type Summary,
} from './types';

export interface SimState {
  tMin: number; soc: number; socEst: number; lvdOpen: boolean; resyncMin: number; lastV: number;
  mgr: { g1: boolean; g2: boolean; g3: boolean; crit: boolean; last: number };
}

const GEN_CLASS_LOW = 1; // P_gen < 1 x active load -> low; < 2 x -> medium; else high (assumed classification)

export class Simulation {
  readonly params: SimParams;
  readonly turbine: TurbineModel;
  readonly weather: Weather;
  controls: Controls;
  state!: SimState;
  private mgr = new EnergyManager();

  constructor(params: SimParams, turbine?: TurbineModel) {
    this.params = cloneParams(params);
    this.turbine = turbine ?? buildTurbine(this.params.scenario.turbine, this.params.design);
    this.weather = generateWeather(this.params);
    this.controls = JSON.parse(JSON.stringify(this.params.scenario.controls)) as Controls;
    this.reset();
  }

  get totalSteps(): number {
    return Math.round((this.params.scenario.days * 24 * 60) / this.params.scenario.stepMin);
  }
  get done(): boolean { return this.state.tMin >= this.params.scenario.days * 24 * 60 - 1e-9; }

  reset(): void {
    const s = this.params.scenario;
    this.mgr = new EnergyManager();
    this.controls = JSON.parse(JSON.stringify(s.controls)) as Controls;
    this.state = { tMin: 0, soc: s.initialSoc, socEst: s.initialSoc, lvdOpen: false, resyncMin: 0, lastV: ocvAt(s.initialSoc), mgr: this.mgr.snapshot() };
  }
  snapshot(): { state: SimState; controls: Controls } {
    return { state: { ...this.state, mgr: this.mgr.snapshot() }, controls: JSON.parse(JSON.stringify(this.controls)) as Controls };
  }
  restore(snap: { state: SimState; controls: Controls }): void {
    this.state = { ...snap.state };
    this.mgr.restore(snap.state.mgr);
    this.controls = JSON.parse(JSON.stringify(snap.controls)) as Controls;
  }

  private scheduled(l: LoadDef, hod: number, inProfile: boolean): boolean {
    const o = this.controls.loadOverride[l.id];
    if (o === 'on') return true;
    if (o === 'off') return false;
    if (!inProfile) return false;
    return l.hours.some(([a, b]) => hod >= a && hod < b);
  }

  step(): StepRecord {
    const { design: d, scenario: sc } = this.params;
    const b = d.battery;
    const st = this.state;
    const dtMin = sc.stepMin;
    const dt = dtMin / 60;
    const tMid = st.tMin + dtMin / 2;
    const w = weatherAt(this.weather, this.params, tMid);
    const hoursSinceStart = tMid / 60;
    const fault = (t: FaultType) => sc.faults.find((f) => f.type === t && hoursSinceStart >= f.startHour && hoursSinceStart < f.endHour);
    const faultCount = sc.faults.filter((f) => hoursSinceStart >= f.startHour && hoursSinceStart < f.endHour).length;
    const c = this.controls;
    const capAh = b.capacityWh / b.nominalV;

    const batteryConn = sc.batteryEnabled && c.s3 && !fault('batteryDisconnected');
    const busDead = sc.batteryEnabled && !batteryConn;
    const comms = !!fault('commsLoss');

    // ---- generation
    const shade = fault('pvShading');
    const gEff = w.G * (1 - (shade ? shade.magnitude ?? 0.6 : 0));
    const pvOk = sc.pvEnabled && c.s1 && !fault('cc1Failure') && !busDead;
    const pvAvail = pvPower(d.pv.pStcW, gEff, w.Ta);
    const pPv = pvOk ? pvAvail : 0;

    const vWind = fault('overspeed') ? Math.max(w.v, d.wind.brakeTripSpeed + 1) : w.v;
    const overTrip = !!fault('overspeed') && vWind > d.wind.brakeTripSpeed;
    const braked = c.swB || busDead || !!fault('cc2Failure') || overTrip || vWind >= this.turbine.cutOut;
    const windAvail = sc.windEnabled ? this.turbine.power(vWind, w.rho) * d.wind.cc2Eff : 0;
    const windOk = sc.windEnabled && c.s2 && !braked;
    const pWind = windOk ? windAvail : 0;
    const pGen = pPv + pWind;

    // ---- management decision (uses the ESP32 *estimated* SoC)
    const mgmtActive = sc.managementEnabled && batteryConn && !comms;
    let mAct = 0;
    let tier = this.mgr.tier();
    if (mgmtActive) {
      const r = this.mgr.update(st.socEst, st.lastV, st.tMin, d);
      tier = r.tier;
      mAct = r.changed ? r.direction : r.blocked ? 3 : 0;
    } else if (!sc.managementEnabled) tier = 0;
    const tierApplied = mgmtActive ? tier : 0;

    // ---- loads
    const inProfile = (l: LoadDef) => (sc.profile === 'custom' ? true : l.profiles.includes(sc.profile));
    const ordered = [...d.loads].sort((a, z) => a.priority - z.priority);
    const demand: Record<string, number> = {};
    const served: Record<string, number> = {};
    const lstate: Record<string, LoadState> = {};
    const cands: LoadDef[] = [];
    for (const l of ordered) {
      const on = this.scheduled(l, w.hod, inProfile(l));
      demand[l.id] = on ? l.powerW : 0;
      served[l.id] = 0;
      if (!on) lstate[l.id] = 'idle';
      else if (busDead) lstate[l.id] = 'dead';
      else if (st.lvdOpen && !l.upstreamOfLvd) lstate[l.id] = 'lvd';
      else if (comms && l.relay) lstate[l.id] = 'relay';
      else if (tierApplied > 0 && l.shedTier > 0 && tierApplied >= l.shedTier) lstate[l.id] = 'shed';
      else cands.push(l);
    }

    // ---- battery discharge capability
    const ocv = ocvAt(st.soc);
    const floor = st.lvdOpen ? b.deepSleepSoc : this.socFloor();
    let pDisCap = 0;
    if (batteryConn) {
      const iAvail = Math.max(0, st.soc - floor) * capAh * b.etaD / dt;
      const iLim = Math.min(b.maxContA, iAvail);
      pDisCap = iLim * (ocv - iLim * b.internalR);
    }
    let avail = pGen + pDisCap;
    let dServed = 0;
    for (const l of cands) {
      if (l.powerW <= avail + 1e-9) { avail -= l.powerW; served[l.id] = l.powerW; dServed += l.powerW; lstate[l.id] = 'on'; }
      else lstate[l.id] = 'unserved';
    }
    const direct = Math.min(pGen, dServed);
    const dis = dServed - direct;
    const surplus = pGen - direct;

    // ---- charging
    let pChg = 0;
    let iChg = 0;
    let vTerm = ocv;
    let absorbing = false;
    if (batteryConn && surplus > 1e-9) {
      absorbing = st.soc >= 0.95;
      const iHead = Math.max(0, (1 - st.soc) * capAh / (b.etaC * dt));
      const iTaper = st.soc > 0.95 ? (10 * (1 - st.soc)) / 0.05 : Infinity;
      const iLim = Math.max(0, Math.min(b.maxContA, iTaper, iHead));
      if (absorbing) {
        iChg = Math.min(surplus / d.cc1.absorbV, iLim);
        vTerm = d.cc1.absorbV;
      } else {
        iChg = Math.min(chargeCurrentFor(surplus, ocv, b.internalR), iLim);
        vTerm = ocv + iChg * b.internalR;
      }
      pChg = iChg * vTerm;
    }
    const remaining = surplus - pChg;
    const windSurplus = Math.min(remaining, pWind);
    const pDump = Math.min(windSurplus, d.wind.dumpRatingW);
    const pCurt = Math.max(0, remaining - pDump);

    // ---- discharge and SoC update
    let iDis = 0;
    if (batteryConn && dis > 1e-9) {
      iDis = dischargeCurrentFor(dis, ocv, b.internalR);
      vTerm = ocv - iDis * b.internalR;
    }
    let soc = st.soc;
    if (batteryConn) {
      soc += (b.etaC * iChg * dt) / capAh - (iDis * dt) / (b.etaD * capAh);
      soc = Math.min(1, Math.max(0, soc));
    }
    const iBat = iChg - iDis;
    const vBat = batteryConn ? vTerm : 0;

    // ---- ESP32 coulomb counting estimate with resync
    let socEst = st.socEst;
    let resyncMin = st.resyncMin;
    let resync = 0;
    if (batteryConn && !comms) {
      const off = fault('sensorOffset');
      const iMeas = iBat + (off ? off.magnitude ?? 0.005 : 0);
      socEst += (iMeas > 0 ? b.etaC * iMeas * dt : (iMeas * dt) / b.etaD) / capAh;
      if (vBat >= d.cc1.absorbV - 0.2 && Math.abs(iMeas) < 0.5) resyncMin += dtMin;
      else resyncMin = 0;
      if (resyncMin >= d.management.resyncMin) { if (socEst < 0.9999) resync = 1; socEst = 1; resyncMin = 0; }
      socEst = Math.min(1, Math.max(0, socEst));
    }

    // ---- LVD1 (hardware) evaluated at end of step for the next step
    let lvdOpen = st.lvdOpen;
    if (batteryConn) {
      // A load that cannot be served from a battery sitting at the critical level means the pack voltage has collapsed: LVD1 opens.
      const starved = ordered.some((l) => lstate[l.id] === 'unserved') && soc <= this.socFloor() + 0.02;
      if (!lvdOpen && (soc <= this.socFloor() + 1e-9 || vBat <= b.lvdOpenV || starved)) lvdOpen = true;
      else if (lvdOpen && ocvAt(soc) >= b.lvdCloseV && soc > this.socFloor() + 1e-6) lvdOpen = false;
    }

    // ---- bookkeeping
    let pShed = 0, pUnserved = 0, pDemand = 0;
    for (const l of ordered) {
      const miss = demand[l.id] - served[l.id];
      pDemand += demand[l.id];
      if (miss > 0) {
        if (lstate[l.id] === 'shed' || lstate[l.id] === 'relay') pShed += miss;
        else pUnserved += miss;
      }
    }
    const pServed = dServed;
    const tBat = w.Ta + 2 + 0.2 * Math.abs(iBat) + (fault('batteryOverTemp') ? 25 : 0);
    const omega = this.turbine.rotorSpeed(vWind);
    const k = (relay: string) => {
      const l = ordered.find((x) => x.relay === relay);
      return l && (lstate[l.id] === 'on' || lstate[l.id] === 'unserved') ? 1 : 0;
    };
    const ratio = pGen / Math.max(1, pDemand);
    const genClass = ratio < GEN_CLASS_LOW ? 0 : ratio < 2 ? 1 : 2;

    const rec: StepRecord = {
      t: st.tMin, hod: w.hod, day: w.day, G: gEff, gClear: w.gClear, Ta: w.Ta, v: vWind,
      pvAvail: sc.pvEnabled ? pvAvail : 0, pPv, windAvail, pWind, pGen, pDump, pCurt,
      pDemand, pServed, pShed, pUnserved, pBat: pChg - dis, iBat, vBat, tBat,
      socTrue: soc, socEst, rotorRpm: braked ? 0 : (omega * 60) / (2 * Math.PI),
      k0: braked ? 1 : 0, k1: k('K1'), k2: k('K2'), k3: k('K3'), lvd: st.lvdOpen ? 1 : 0, rd: pDump > 0.5 ? 1 : 0,
      tier: tierApplied, genClass, aTemp: tBat >= b.overTempC ? 1 : 0, aCurr: iChg > b.recommendedChargeA ? 1 : 0,
      mgmtAction: mAct, resync, faultActive: faultCount, demand, served, loadState: lstate,
      isolators: { s1: c.s1, s2: c.s2, s3: c.s3, s4: c.s4, swB: c.swB },
    };
    this.state = { tMin: st.tMin + dtMin, soc, socEst, lvdOpen, resyncMin, lastV: batteryConn ? vBat : st.lastV, mgr: this.mgr.snapshot() };
    return rec;
  }

  private socFloor(): number { return this.params.design.management.criticalSoc; }
}

/** Run a full scenario. Deterministic for a given params + seed. */
export function runSimulation(params: SimParams, turbine?: TurbineModel, keepRecords?: StepRecord[]): RunResult {
  const sim = new Simulation(params, turbine);
  const { design: d, scenario: sc } = sim.params;
  const dt = sc.stepMin / 60;
  const capAh = d.battery.capacityWh / d.battery.nominalV;
  const series: Series = {};
  let keys: string[] | null = null;
  const loadIds = d.loads.map((l) => l.id);
  const essential = new Set(d.loads.filter((l) => l.cls === 'essential').map((l) => l.id));

  const a = { ePv: 0, eWind: 0, eDemand: 0, eServed: 0, eUnserved: 0, eShed: 0, eCurt: 0, eDump: 0, eDirect: 0, eChg: 0, eDis: 0, ahThru: 0, outH: 0, outEssDemand: 0, outEssMiss: 0, shed: 0, lvdEv: 0, resync: 0, excH: 0, excN: 0, minSoc: 1, maxErr: 0 };
  let prevLvd = 0;
  let last: StepRecord | null = null;
  while (!sim.done) {
    const r = sim.step();
    last = r;
    keepRecords?.push(r);
    if (!keys) {
      keys = Object.keys(r).filter((x) => typeof (r as unknown as Record<string, unknown>)[x] === 'number');
      for (const kx of keys) series[kx] = [];
      for (const id of loadIds) { series[`demand_${id}`] = []; series[`served_${id}`] = []; }
    }
    for (const kx of keys) series[kx].push((r as unknown as Record<string, number>)[kx]);
    for (const id of loadIds) { series[`demand_${id}`].push(r.demand[id] ?? 0); series[`served_${id}`].push(r.served[id] ?? 0); }
    a.ePv += r.pPv * dt; a.eWind += r.pWind * dt;
    a.eDemand += r.pDemand * dt; a.eServed += r.pServed * dt;
    a.eShed += r.pShed * dt; a.eUnserved += (r.pShed + r.pUnserved) * dt;
    a.eCurt += r.pCurt * dt; a.eDump += r.pDump * dt;
    const direct = Math.min(r.pGen, r.pServed);
    a.eDirect += direct * dt;
    a.eChg += Math.max(0, r.pBat + (r.pServed - direct)) * dt;
    a.eDis += (r.pServed - direct) * dt;
    a.ahThru += Math.abs(r.iBat) * dt;
    let essMiss = false;
    for (const id of essential) if ((r.demand[id] ?? 0) - (r.served[id] ?? 0) > 1e-9) { essMiss = true; a.outEssMiss += ((r.demand[id] ?? 0) - (r.served[id] ?? 0)) * dt; }
    for (const id of essential) a.outEssDemand += (r.demand[id] ?? 0) * dt;
    if (essMiss) a.outH += dt;
    if (r.mgmtAction === 1) a.shed++;
    if (r.lvd === 1 && prevLvd === 0) a.lvdEv++;
    prevLvd = r.lvd;
    a.resync += r.resync;
    if (r.aCurr) { a.excH += dt; a.excN++; }
    a.minSoc = Math.min(a.minSoc, r.socTrue);
    a.maxErr = Math.max(a.maxErr, Math.abs(r.socEst - r.socTrue));
  }
  const hours = sc.days * 24;
  const eGen = a.ePv + a.eWind;
  const summary: Summary = {
    hours, ePv: a.ePv, eWind: a.eWind, eGen, windShare: eGen > 0 ? a.eWind / eGen : 0,
    eDemand: a.eDemand, eServed: a.eServed, eUnserved: a.eUnserved, eShed: a.eShed, eInvoluntary: a.eUnserved - a.eShed,
    lpsp: a.eDemand > 0 ? a.eUnserved / a.eDemand : 0, lpspEssential: a.outEssDemand > 0 ? a.outEssMiss / a.outEssDemand : 0,
    essentialOutageHours: a.outH, eCurt: a.eCurt, eDump: a.eDump,
    utilisation: eGen > 0 ? (eGen - a.eCurt - a.eDump) / eGen : 0,
    eDirect: a.eDirect, eChg: a.eChg, eDis: a.eDis,
    batteryThroughputAh: a.ahThru, equivalentCycles: sc.batteryEnabled ? a.ahThru / (2 * capAh) : 0,
    roundTripEff: a.eChg > 1 ? (a.eDis + ((last?.socTrue ?? sc.initialSoc) - sc.initialSoc) * d.battery.capacityWh * d.battery.etaD) / a.eChg : 0,
    shedEvents: a.shed, lvdEvents: a.lvdEv,
    autonomyDays: a.eDemand > 0 ? (d.battery.capacityWh * d.battery.dod * d.battery.etaDesign) / (a.eDemand / sc.days) : 0,
    cfPv: sc.pvEnabled ? a.ePv / (d.pv.pStcW * hours) : 0,
    cfWind: sc.windEnabled && sim.turbine.ratedW > 0 ? a.eWind / (sim.turbine.ratedW * hours) : 0,
    chargeExceedHours: a.excH, chargeExceedSteps: a.excN,
    minSoc: a.minSoc, finalSoc: last?.socTrue ?? sc.initialSoc, maxSocEstError: a.maxErr, resyncEvents: a.resync,
    conservationGen: 0, conservationServed: 0,
  };
  summary.conservationGen = eGen - (a.eDirect + a.eChg + a.eCurt + a.eDump);
  summary.conservationServed = a.eServed - (a.eDirect + a.eDis);
  return { disclaimer: DISCLAIMER, simulated: true, seed: sc.seed, params: sim.params, turbineName: sim.turbine.name, summary, series };
}
