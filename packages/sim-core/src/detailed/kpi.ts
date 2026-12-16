/**
 * Phase 6 KPIs for the detailed engine (brief Section 9). Definitions:
 *  - a scheduled load is UNSERVED for a step when it receives less than half its design power; unserved energy = design power x dt;
 *  - MPPT tracking efficiency = sum(PV power) / sum(true MPP power), sampled every 60 s while P&O is actively tracking;
 *  - energy round trip = discharged / charged terminal energy, corrected for the SoC change; null if under 0.1 Ah-equivalents of capacity moved.
 */
import type { SimParams } from '../types';
import { Cable, Fuse, LFP_OCV, Shunt } from './components';
import { DetailedRun, type RunOptions, type RunResult } from './run';

export interface Stress { id: string; maxI_A: number; maxLoading: number; i2tMarginPct?: number; maxT_C?: number; maxDrop_V?: number }
export interface Kpis {
  demandWh: number; unservedWh: number; lpsp: number; lpspEssential: number;
  shedEvents: number; lvdOpenings: number; maxSocEstError: number; minSoc: number; finalSoc: number; minCell_V: number;
  maxChargeA: number; hoursAbove10A: number; hoursAbove20A: number; maxPackT_C: number; balancingWh: number;
  chargeWh: number; dischargeWh: number; roundTripEff: number | null;
  mpptTrackingEff: number | null; cc1Eff: number | null;
  cc1ModeHours: Record<string, number>; cc2ModeHours: Record<string, number>;
  stress: Stress[];
}

export function runWithKpis(params: SimParams, opts: RunOptions = {}): { result: RunResult; kpi: Kpis } {
  const run = new DetailedRun(params, opts);
  const p = run.plant, d = params.design;
  const loads = d.loads.filter((l) => ['L1', 'L3', 'L4', 'L5', 'L6'].includes(l.id));
  const prevIn = new Map(loads.map((l) => [l.id, 0]));
  const dem = { all: 0, ess: 0 }, uns = { all: 0, ess: 0 };
  const stressIds = p.c.comps.filter((c) => c instanceof Fuse || c instanceof Shunt || c instanceof Cable);
  const stress = new Map<string, Stress>(stressIds.map((c) => [c.id, { id: c.id, maxI_A: 0, maxLoading: 0 }]));
  const k: Kpis = {
    demandWh: 0, unservedWh: 0, lpsp: 0, lpspEssential: 0, shedEvents: 0, lvdOpenings: 0, maxSocEstError: 0, minSoc: Infinity, finalSoc: 0, minCell_V: Infinity,
    maxChargeA: 0, hoursAbove10A: 0, hoursAbove20A: 0, maxPackT_C: -Infinity, balancingWh: 0, chargeWh: 0, dischargeWh: 0, roundTripEff: null,
    mpptTrackingEff: null, cc1Eff: null, cc1ModeHours: {}, cc2ModeHours: {}, stress: [],
  };
  const soc = () => p.pack.cells.reduce((a, c) => a + c.soc, 0) / p.pack.cells.length;
  const soc0 = soc();
  let tier = p.mgr.tier(), mppP = 0, mppAvail = 0, nextMpp = 0, ccIn = 0, ccOut = 0;
  while (!run.done) {
    const dt = run.step(), sol = run.lastSol!, h = dt / 3600;
    for (const l of loads) {
      const eIn = p.c.ledger.get(l.id)!.eIn_J, got = eIn - prevIn.get(l.id)!;
      prevIn.set(l.id, eIn);
      if (!p.want.has(l.id as 'L1')) continue;
      const e = l.powerW * h, lost = got < 0.5 * l.powerW * dt ? e : 0;
      dem.all += e; uns.all += lost;
      if (l.cls === 'essential') { dem.ess += e; uns.ess += lost; }
    }
    const t2 = p.mgr.tier(); if (t2 > tier) k.shedEvents++; tier = t2;
    const i = p.pack.i_A(sol), v = sol.v[p.nodes.bp], s = soc();
    if (i > 0) k.chargeWh += v * i * h; else k.dischargeWh += -v * i * h;
    k.maxChargeA = Math.max(k.maxChargeA, i);
    if (i > d.battery.recommendedChargeA) k.hoursAbove10A += h;
    if (i > d.battery.maxContA) k.hoursAbove20A += h;
    k.minSoc = Math.min(k.minSoc, s);
    k.maxSocEstError = Math.max(k.maxSocEstError, Math.abs(p.st.socEst - s));
    k.maxPackT_C = Math.max(k.maxPackT_C, p.pack.t_C);
    const cv = p.pack.cellVoltages_V(sol);
    cv.forEach((vc, n) => { k.minCell_V = Math.min(k.minCell_V, vc); if (p.pack.cells[n].bleed) k.balancingWh += vc * p.pack.p.bleed_A * h; });
    for (const c of stressIds) {
      const x = stress.get(c.id)!;
      const amps = Math.abs((c.readings(sol) as { i_A: number }).i_A);
      x.maxI_A = Math.max(x.maxI_A, amps);
      if (c instanceof Fuse) { x.maxLoading = x.maxI_A / c.rating_A; x.i2tMarginPct = Math.min(x.i2tMarginPct ?? 100, 100 * (1 - c.x)); }
      else if (c instanceof Shunt) x.maxLoading = x.maxI_A / c.rated_A;
      else if (c instanceof Cable) { x.maxLoading = x.maxI_A / c.ampacity_A; x.maxT_C = Math.max(x.maxT_C ?? -Infinity, c.t_C); x.maxDrop_V = Math.max(x.maxDrop_V ?? 0, Math.abs(c.readings(sol).dropTotal_V)); }
    }
    if (p.pv) {
      const m = p.pv.fw.mode; k.cc1ModeHours[m] = (k.cc1ModeHours[m] ?? 0) + h;
      const r = p.pv.cc1.readings(sol);
      if (r.pin_W > 1) { ccIn += (r.pin_W - r.pStab_W) * h; ccOut += r.pout_W * h; }
      if (run.t_s >= nextMpp && p.pv.fw.tracking && p.pv.arr.g_Wm2 > 50) { nextMpp = run.t_s + 60; mppAvail += p.pv.arr.mpp().p_W; mppP += r.pin_W; }
    }
    if (p.wt) { const m = p.wt.fw.mode; k.cc2ModeHours[m] = (k.cc2ModeHours[m] ?? 0) + h; }
  }
  k.demandWh = dem.all; k.unservedWh = uns.all;
  k.lpsp = dem.all > 0 ? uns.all / dem.all : 0; k.lpspEssential = dem.ess > 0 ? uns.ess / dem.ess : 0;
  k.lvdOpenings = p.c.eventLog.filter((e) => e.component === 'LVD1' && e.kind === 'opened').length;
  k.finalSoc = soc();
  const capWh = (d.battery.capacityWh / d.battery.nominalV) * p.pack.p.series * LFP_OCV.value(0.5);
  if (k.chargeWh > 0.1 * capWh) k.roundTripEff = (k.dischargeWh + (k.finalSoc - soc0) * capWh) / k.chargeWh;
  k.mpptTrackingEff = mppAvail > 0 ? mppP / mppAvail : null;
  k.cc1Eff = ccIn > 0 ? ccOut / ccIn : null;
  k.stress = [...stress.values()];
  return { result: run.result(), kpi: k };
}
