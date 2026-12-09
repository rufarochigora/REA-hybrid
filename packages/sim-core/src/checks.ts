import { activeLoads, airDensity, dailyEnergyWh, connectedW } from './params';
import type { DesignParams } from './types';

export interface Check { id: string; label: string; formula: string; value: number; unit: string; status: 'ok' | 'warn' | 'info'; note?: string }

export function systemEfficiency(d: DesignParams): number {
  const e = d.efficiency;
  return e.temperature * e.controller * e.wiring * e.mismatch;
}

/** Section 4.2 engineering design calculations, recomputed from the parameters. */
export function engineeringChecks(d: DesignParams): Check[] {
  const eta = systemEfficiency(d);
  const base = dailyEnergyWh(activeLoads(d, 'baseline'));
  const stress = dailyEnergyWh(activeLoads(d, 'stress'));
  const ess = dailyEnergyWh(activeLoads(d, 'essential'));
  const psh = d.efficiency.psh;
  const b = d.battery;
  const usable = b.capacityWh * b.dod;
  const deliverable = usable * b.etaDesign;
  const rho = airDensity(d.site.altitudeM);
  const A = Math.PI * Math.pow(d.wind.rotorDiaM / 2, 2);
  const pw = (v: number) => 0.5 * rho * A * v ** 3;
  const out: Check[] = [];
  const add = (c: Check) => out.push(c);
  add({ id: 'eta', label: 'System efficiency for PV sizing', formula: 'η_sys = η_temp·η_ctrl·η_wire·η_mismatch', value: eta, unit: '-', status: 'info' });
  const pvReq = (e: number, h: number) => e / (h * eta);
  add({ id: 'pv-base', label: `Required PV, baseline (${base} Wh/day, ${psh} PSH)`, formula: 'P_pv = E_load / (PSH·η_sys)', value: pvReq(base, psh), unit: 'W', status: pvReq(base, psh) <= d.pv.pStcW ? 'ok' : 'warn' });
  add({ id: 'pv-stress', label: `Required PV, stress (${stress} Wh/day, ${psh} PSH)`, formula: 'P_pv = E_load / (PSH·η_sys)', value: pvReq(stress, psh), unit: 'W', status: pvReq(stress, psh) <= d.pv.pStcW ? 'ok' : 'warn' });
  add({ id: 'pv-stress-low', label: `Required PV, stress at ${d.efficiency.pshLow} PSH`, formula: 'P_pv = E_load / (PSH·η_sys)', value: pvReq(stress, d.efficiency.pshLow), unit: 'W', status: pvReq(stress, d.efficiency.pshLow) <= d.pv.pStcW ? 'ok' : 'warn', note: `Selected PV is ${d.pv.pStcW} Wp.` });
  const cNom = ess / (b.dod * b.etaDesign);
  add({ id: 'bat-ess', label: `Battery for essential load, 1 day (${ess} Wh)`, formula: 'C_nom = E / (DoD·η_d)', value: cNom, unit: 'Wh', status: cNom <= b.capacityWh ? 'ok' : 'warn', note: `= ${(cNom / b.nominalV).toFixed(1)} Ah at ${b.nominalV} V; selected ${(b.capacityWh / b.nominalV).toFixed(1)} Ah.` });
  add({ id: 'usable', label: 'Usable battery energy', formula: 'E_use = C·DoD', value: usable, unit: 'Wh', status: 'info', note: `${deliverable.toFixed(1)} Wh deliverable after discharge efficiency.` });
  add({ id: 'aut-ess', label: 'Autonomy, essential load', formula: 'E_use·η_d / E_day', value: deliverable / ess, unit: 'days', status: 'info' });
  add({ id: 'aut-base', label: 'Autonomy, baseline load', formula: 'E_use·η_d / E_day', value: deliverable / base, unit: 'days', status: 'info' });
  add({ id: 'aut-stress', label: 'Autonomy, stress load', formula: 'E_use·η_d / E_day', value: deliverable / stress, unit: 'days', status: 'info' });
  const iMax = d.pv.maxChargeA + d.wind.maxChargeA;
  add({ id: 'ichg', label: 'Maximum combined charge current', formula: 'I = I_pv,max + I_wind,max', value: iMax, unit: 'A', status: iMax > b.maxContA ? 'warn' : iMax > b.recommendedChargeA ? 'warn' : 'ok', note: iMax > b.recommendedChargeA ? `Exceeds the ${b.recommendedChargeA} A recommended charge current${iMax > b.maxContA ? ' and the maximum' : ' (within the ' + b.maxContA + ' A maximum)'}. A 30-40 Ah battery is the upgrade path.` : undefined });
  add({ id: 'rho', label: 'Air density at site altitude (assumed)', formula: 'interpolated 1.225 / 1.068 / 1.02 kg/m³ at 0 / 1000 / 1400 m', value: rho, unit: 'kg/m³', status: 'info' });
  add({ id: 'sweep', label: 'Rotor swept area', formula: 'A = π(D/2)²', value: A, unit: 'm²', status: 'info' });
  add({ id: 'pw5', label: 'Power in the wind at 5 m/s', formula: 'P = ½ρAv³', value: pw(5), unit: 'W', status: 'info' });
  add({ id: 'pwr', label: `Power in the wind at ${d.wind.ratedSpeed} m/s`, formula: 'P = ½ρAv³', value: pw(d.wind.ratedSpeed), unit: 'W', status: 'info' });
  add({ id: 'cp', label: 'Overall conversion at rated speed', formula: 'C = P_rated / (½ρAv_r³)', value: d.wind.ratedW / pw(d.wind.ratedSpeed), unit: '-', status: 'info', note: 'Betz limit 0.593.' });
  const cu = d.cables.copperOhmMm2PerM;
  const rPv = (cu * 2 * d.cables.pvLenM) / d.cables.pvMm2;
  add({ id: 'dv-pv', label: 'PV cable voltage drop at Imp', formula: 'ΔV% = I·(ρ·2L/S)/Vmp', value: (100 * rPv * d.pv.imp) / d.pv.vmp, unit: '%', status: (100 * rPv * d.pv.imp) / d.pv.vmp > 3 ? 'warn' : 'ok', note: 'Copper at about 70 °C (0.0206 Ω·mm²/m).' });
  const rT = (cu * d.cables.turbineLenM) / d.cables.turbineMm2;
  add({ id: 'dv-wt', label: 'Turbine AC cable line-line drop', formula: 'ΔV_LL = √3·I_ph·R', value: Math.sqrt(3) * d.cables.turbinePhaseA * rT, unit: 'V', status: 'info' });
  add({ id: 'loss-wt', label: 'Turbine AC cable loss', formula: 'P = 3·I_ph²·R', value: 3 * d.cables.turbinePhaseA ** 2 * rT, unit: 'W', status: 'info' });
  const vTop = Math.max(d.cc1.absorbV, 14.4); // upper end of the 14.2-14.4 V absorption range
  const pd = (vTop ** 2) / d.wind.dumpOhm;
  add({ id: 'dump', label: `Dump load dissipation at ${vTop} V`, formula: 'P = V²/R', value: pd, unit: 'W', status: pd <= d.wind.dumpRatingW ? 'ok' : 'warn', note: `Rating ${d.wind.dumpRatingW} W.` });
  add({ id: 'loads', label: 'Baseline connected load', formula: 'Σ P_i', value: connectedW(activeLoads(d, 'baseline')), unit: 'W', status: 'info', note: `Stress: ${connectedW(activeLoads(d, 'stress'))} W connected.` });
  const loadA = connectedW(activeLoads(d, 'stress')) / b.nominalV;
  add({ id: 'iload', label: 'Stress-load battery discharge current', formula: 'I = P/V', value: loadA, unit: 'A', status: loadA > b.maxContA ? 'warn' : 'ok' });
  const f4 = d.fuses.F4;
  add({ id: 'f4', label: 'Battery fuse F4 vs battery peak current', formula: 'F4 ≥ I_cont and ≤ cable rating', value: f4, unit: 'A', status: f4 < b.maxContA ? 'warn' : 'ok', note: `Battery continuous ${b.maxContA} A, peak ${b.maxPeakA} A.` });
  return out;
}
