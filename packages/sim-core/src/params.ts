import type { DesignParams, LoadDef, ProfileId, ScenarioSettings, SimParams, TurbineSpec } from './types';

export const DEFAULT_LOADS: LoadDef[] = [
  { id: 'L1', name: 'LED lighting', powerW: 12, cls: 'essential', hours: [[18, 24]], profiles: ['baseline', 'stress', 'essential'], shedTier: 0, relay: null, fuse: 'F5', priority: 1 },
  { id: 'L2', name: 'ESP32 + sensors', powerW: 1.5, cls: 'essential', hours: [[0, 24]], profiles: ['baseline', 'stress', 'essential'], shedTier: 0, relay: null, fuse: 'F6', upstreamOfLvd: true, priority: 0 },
  { id: 'L3', name: 'USB / communications', powerW: 10, cls: 'essential', hours: [[6, 7], [18, 19]], profiles: ['baseline', 'stress', 'essential'], shedTier: 3, relay: null, fuse: 'F7', priority: 2 },
  { id: 'L4', name: 'DC fan', powerW: 12, cls: 'controllable', hours: [[10, 16]], profiles: ['baseline', 'stress'], shedTier: 2, relay: 'K1', fuse: 'F8', priority: 3 },
  { id: 'L5', name: 'DC pump', powerW: 25, cls: 'controllable', hours: [[12, 13]], profiles: ['baseline', 'stress'], shedTier: 1, relay: 'K2', fuse: 'F9', priority: 4 },
  { id: 'L6', name: 'Resistive test bank', powerW: 20, cls: 'controllable', hours: [[9, 15]], profiles: ['stress'], shedTier: 1, relay: 'K3', fuse: 'F9', priority: 5 },
];

export function defaultDesign(): DesignParams {
  return {
    pv: { pStcW: 100, vmp: 18.5, imp: 5.4, voc: 22.5, isc: 6, tiltDeg: 17, maxChargeA: 7.35 },
    cc1: { ratedA: 15, absorbV: 14.2, floatV: 13.5 },
    wind: { ratedW: 100, ratedSpeed: 10.5, cutIn: 3.0, startUp: 2.0, rotorDiaM: 1.15, hubHeightM: 6, cc2Eff: 0.88, maxChargeA: 8.3, dumpOhm: 1.5, dumpRatingW: 200, brakeTripSpeed: 15 },
    battery: { capacityWh: 256, nominalV: 12.8, dod: 0.8, etaDesign: 0.95, etaC: 0.97, etaD: 0.97, internalR: 0.025, maxContA: 20, maxPeakA: 40, recommendedChargeA: 10, bmsOverV: 15.6, lvdOpenV: 11.8, lvdCloseV: 12.8, overTempC: 45, deepSleepSoc: 0.05 },
    efficiency: { temperature: 0.85, controller: 0.96, wiring: 0.98, mismatch: 0.95, psh: 5.0, pshLow: 4.5 },
    site: { latitudeDeg: 19.5, altitudeM: 1400, albedo: 0.2 },
    management: { tier1Shed: 0.5, tier2Shed: 0.35, tier3Shed: 0.25, criticalSoc: 0.2, restoreMargin: 0.15, dwellMin: 5, resyncMin: 10 },
    cables: { pvMm2: 2.5, pvLenM: 5, turbineMm2: 6, turbineLenM: 10, copperOhmMm2PerM: 0.0206, turbinePhaseA: 7.8 },
    fuses: { F1: 10, F2: 15, F3: 15, F4: 30, F5: 5, F6: 3, F7: 5, F8: 3, F9: 5 },
    loads: DEFAULT_LOADS.map((l) => ({ ...l, hours: l.hours.map((h) => [...h] as [number, number]) })),
  };
}

export const WT1_SPEC: TurbineSpec = { archetype: 'wt1', sizing: 'equalArea', matchSpeeds: false };

export function defaultScenario(): ScenarioSettings {
  return {
    name: 'Default', seed: 42, days: 3, stepMin: 1, startDayOfYear: 100,
    psh: 5.0, clearnessA: 4, clearnessB: 1.6, windMean: 4.0, weibullK: 2, windAutocorr: 0.92, diurnalAmp: 0.25,
    ambientMeanC: 22, ambientSwingC: 6, irradianceNoise: 0.1,
    profile: 'baseline', managementEnabled: true, pvEnabled: true, windEnabled: true, batteryEnabled: true,
    initialSoc: 0.8, turbine: { ...WT1_SPEC }, faults: [],
    controls: { s1: true, s2: true, s3: true, s4: false, swB: false, loadOverride: {} },
  };
}

export function defaultParams(): SimParams {
  return { design: defaultDesign(), scenario: defaultScenario() };
}

export function cloneParams(p: SimParams): SimParams {
  return JSON.parse(JSON.stringify(p)) as SimParams;
}

export interface Preset { id: string; name: string; description: string; apply: (s: ScenarioSettings) => ScenarioSettings }

export const PRESETS: Preset[] = [
  { id: 'clear', name: 'Clear day', description: 'Typical 5.0 PSH, 4.0 m/s site, baseline load, 1 day.', apply: (s) => ({ ...s, days: 1, psh: 5.0, clearnessA: 6, clearnessB: 1.2, windMean: 4.0, profile: 'baseline', faults: [] }) },
  { id: 'cloudy', name: 'Cloudy week', description: 'Low clearness index for 7 days, stress load: where storage and management matter.', apply: (s) => ({ ...s, days: 7, psh: 3.2, clearnessA: 2, clearnessB: 3, profile: 'stress', initialSoc: 0.6, faults: [] }) },
  { id: 'windy', name: 'Windy site 5.5 m/s', description: 'Annual mean 5.5 m/s at hub height, typical sun.', apply: (s) => ({ ...s, days: 7, psh: 5.0, clearnessA: 4, clearnessB: 1.6, windMean: 5.5, faults: [] }) },
  { id: 'calm', name: 'Calm site 3 m/s', description: 'Annual mean 3.0 m/s: wind adds very little.', apply: (s) => ({ ...s, days: 7, windMean: 3.0, faults: [] }) },
  { id: 'stress', name: 'Stress load', description: 'Adds the 20 W test bank (345 Wh/day), low-sun 4.5 PSH.', apply: (s) => ({ ...s, days: 5, profile: 'stress', psh: 4.5, faults: [] }) },
  { id: 'fault', name: 'Fault drill', description: 'Battery disconnected 10:00-12:00 and comms loss 14:00-16:00 on day 1; sensor offset on all run.', apply: (s) => ({ ...s, days: 3, faults: [
      { type: 'batteryDisconnected', startHour: 10, endHour: 12 },
      { type: 'commsLoss', startHour: 14, endHour: 16 },
      { type: 'sensorOffset', startHour: 0, endHour: 24 * 30, magnitude: 0.05 },
    ] }) },
];

export function activeLoads(design: DesignParams, profile: ProfileId): LoadDef[] {
  if (profile === 'custom') return design.loads;
  return design.loads.filter((l) => l.profiles.includes(profile));
}

export function dailyEnergyWh(loads: LoadDef[]): number {
  return loads.reduce((a, l) => a + l.powerW * l.hours.reduce((h, [s, e]) => h + (e - s), 0), 0);
}
export function connectedW(loads: LoadDef[]): number {
  return loads.reduce((a, l) => a + l.powerW, 0);
}

/** Air density (kg/m3) interpolated through 1.225 (0 m), 1.068 (1000 m), 1.02 (1400 m); assumed. */
export function airDensity(altM: number): number {
  const pts: [number, number][] = [[0, 1.225], [1000, 1.068], [1400, 1.02]];
  if (altM <= 0) return 1.225;
  for (let i = 1; i < pts.length; i++) {
    if (altM <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((y1 - y0) * (altM - x0)) / (x1 - x0);
    }
  }
  const [x0, y0] = pts[1];
  const [x1, y1] = pts[2];
  return y1 + ((y1 - y0) / (x1 - x0)) * (altM - x1);
}

export interface DesignField { path: string; label: string; unit: string; min: number; max: number; step: number; group: string; assumed?: boolean }

export const DESIGN_FIELDS: DesignField[] = [
  { path: 'pv.pStcW', label: 'PV rated power', unit: 'Wp', min: 10, max: 1000, step: 1, group: 'PV1 / CC1' },
  { path: 'pv.vmp', label: 'PV Vmp', unit: 'V', min: 5, max: 60, step: 0.1, group: 'PV1 / CC1' },
  { path: 'pv.imp', label: 'PV Imp', unit: 'A', min: 0.5, max: 20, step: 0.01, group: 'PV1 / CC1' },
  { path: 'pv.voc', label: 'PV Voc', unit: 'V', min: 5, max: 75, step: 0.1, group: 'PV1 / CC1' },
  { path: 'pv.isc', label: 'PV Isc', unit: 'A', min: 0.5, max: 25, step: 0.01, group: 'PV1 / CC1' },
  { path: 'pv.tiltDeg', label: 'PV tilt', unit: '°', min: 0, max: 90, step: 1, group: 'PV1 / CC1' },
  { path: 'pv.maxChargeA', label: 'Max charge current from PV', unit: 'A', min: 0.5, max: 30, step: 0.05, group: 'PV1 / CC1' },
  { path: 'cc1.ratedA', label: 'CC1 rated current', unit: 'A', min: 1, max: 60, step: 1, group: 'PV1 / CC1' },
  { path: 'cc1.absorbV', label: 'CC1 absorption voltage', unit: 'V', min: 13.6, max: 14.6, step: 0.05, group: 'PV1 / CC1' },
  { path: 'cc1.floatV', label: 'CC1 float voltage', unit: 'V', min: 13.0, max: 14.0, step: 0.05, group: 'PV1 / CC1' },
  { path: 'wind.ratedW', label: 'Turbine rated power', unit: 'W', min: 10, max: 1000, step: 1, group: 'WT1 / CC2' },
  { path: 'wind.ratedSpeed', label: 'Rated wind speed', unit: 'm/s', min: 5, max: 20, step: 0.1, group: 'WT1 / CC2' },
  { path: 'wind.cutIn', label: 'Effective cut-in speed', unit: 'm/s', min: 0.5, max: 8, step: 0.1, group: 'WT1 / CC2', assumed: true },
  { path: 'wind.startUp', label: 'Start-up speed', unit: 'm/s', min: 0.5, max: 6, step: 0.1, group: 'WT1 / CC2' },
  { path: 'wind.rotorDiaM', label: 'Rotor diameter', unit: 'm', min: 0.3, max: 5, step: 0.01, group: 'WT1 / CC2' },
  { path: 'wind.hubHeightM', label: 'Hub height', unit: 'm', min: 2, max: 30, step: 0.5, group: 'WT1 / CC2' },
  { path: 'wind.cc2Eff', label: 'CC2 efficiency', unit: '-', min: 0.5, max: 1, step: 0.01, group: 'WT1 / CC2', assumed: true },
  { path: 'wind.maxChargeA', label: 'Max charge current from wind', unit: 'A', min: 0.5, max: 30, step: 0.1, group: 'WT1 / CC2' },
  { path: 'wind.dumpOhm', label: 'Dump load resistance RD', unit: 'Ω', min: 0.2, max: 20, step: 0.1, group: 'WT1 / CC2' },
  { path: 'wind.dumpRatingW', label: 'Dump load rating', unit: 'W', min: 10, max: 1000, step: 10, group: 'WT1 / CC2' },
  { path: 'wind.brakeTripSpeed', label: 'Overspeed brake test limit', unit: 'm/s', min: 8, max: 30, step: 0.5, group: 'WT1 / CC2' },
  { path: 'battery.capacityWh', label: 'Battery nominal energy', unit: 'Wh', min: 50, max: 5000, step: 1, group: 'BT1' },
  { path: 'battery.nominalV', label: 'Battery nominal voltage', unit: 'V', min: 12, max: 13.2, step: 0.1, group: 'BT1' },
  { path: 'battery.dod', label: 'Depth of discharge', unit: '-', min: 0.3, max: 0.95, step: 0.01, group: 'BT1' },
  { path: 'battery.etaDesign', label: 'Design discharge efficiency', unit: '-', min: 0.8, max: 1, step: 0.01, group: 'BT1' },
  { path: 'battery.etaC', label: 'Charge efficiency (ESP32 / model)', unit: '-', min: 0.8, max: 1, step: 0.01, group: 'BT1' },
  { path: 'battery.etaD', label: 'Discharge efficiency (ESP32 / model)', unit: '-', min: 0.8, max: 1, step: 0.01, group: 'BT1' },
  { path: 'battery.internalR', label: 'Pack internal resistance', unit: 'Ω', min: 0.005, max: 0.2, step: 0.001, group: 'BT1', assumed: true },
  { path: 'battery.maxContA', label: 'Max continuous current', unit: 'A', min: 1, max: 200, step: 1, group: 'BT1' },
  { path: 'battery.maxPeakA', label: 'Peak current', unit: 'A', min: 1, max: 400, step: 1, group: 'BT1' },
  { path: 'battery.recommendedChargeA', label: 'Recommended charge current', unit: 'A', min: 1, max: 100, step: 0.5, group: 'BT1' },
  { path: 'battery.bmsOverV', label: 'BMS over-voltage cut-off', unit: 'V', min: 14.6, max: 16, step: 0.1, group: 'BT1' },
  { path: 'battery.lvdOpenV', label: 'LVD1 opens at', unit: 'V', min: 10, max: 13, step: 0.1, group: 'BT1' },
  { path: 'battery.lvdCloseV', label: 'LVD1 closes at', unit: 'V', min: 11, max: 14, step: 0.1, group: 'BT1' },
  { path: 'battery.overTempC', label: 'Battery over-temperature alarm', unit: '°C', min: 30, max: 70, step: 1, group: 'BT1' },
  { path: 'efficiency.temperature', label: 'Temperature/soiling factor', unit: '-', min: 0.5, max: 1, step: 0.01, group: 'Sizing' },
  { path: 'efficiency.controller', label: 'Controller factor', unit: '-', min: 0.5, max: 1, step: 0.01, group: 'Sizing' },
  { path: 'efficiency.wiring', label: 'Wiring factor', unit: '-', min: 0.5, max: 1, step: 0.01, group: 'Sizing' },
  { path: 'efficiency.mismatch', label: 'Mismatch/other factor', unit: '-', min: 0.5, max: 1, step: 0.01, group: 'Sizing' },
  { path: 'efficiency.psh', label: 'Design peak sun hours', unit: 'h', min: 2, max: 8, step: 0.1, group: 'Sizing', assumed: true },
  { path: 'efficiency.pshLow', label: 'Low-sun design peak sun hours', unit: 'h', min: 2, max: 8, step: 0.1, group: 'Sizing', assumed: true },
  { path: 'site.latitudeDeg', label: 'Latitude (positive = south)', unit: '°S', min: 0, max: 40, step: 0.1, group: 'Site' },
  { path: 'site.altitudeM', label: 'Altitude', unit: 'm', min: 0, max: 3000, step: 10, group: 'Site' },
  { path: 'management.tier1Shed', label: 'Tier 1 shed (L5, L6) below SoC', unit: '-', min: 0.1, max: 0.9, step: 0.01, group: 'Energy management' },
  { path: 'management.tier2Shed', label: 'Tier 2 shed (L4) below SoC', unit: '-', min: 0.1, max: 0.9, step: 0.01, group: 'Energy management' },
  { path: 'management.tier3Shed', label: 'Tier 3 shed (L3) below SoC', unit: '-', min: 0.05, max: 0.9, step: 0.01, group: 'Energy management' },
  { path: 'management.criticalSoc', label: 'Critical SoC', unit: '-', min: 0.05, max: 0.5, step: 0.01, group: 'Energy management' },
  { path: 'management.restoreMargin', label: 'Restore margin above shed SoC', unit: '-', min: 0.02, max: 0.4, step: 0.01, group: 'Energy management' },
  { path: 'management.dwellMin', label: 'Minimum dwell', unit: 'min', min: 0, max: 60, step: 1, group: 'Energy management' },
  { path: 'cables.pvMm2', label: 'PV cable cross-section', unit: 'mm²', min: 0.5, max: 50, step: 0.5, group: 'Cables' },
  { path: 'cables.pvLenM', label: 'PV cable length', unit: 'm', min: 0.5, max: 100, step: 0.5, group: 'Cables' },
  { path: 'cables.turbineMm2', label: 'Turbine cable cross-section', unit: 'mm²', min: 0.5, max: 50, step: 0.5, group: 'Cables' },
  { path: 'cables.turbineLenM', label: 'Turbine cable length', unit: 'm', min: 0.5, max: 100, step: 0.5, group: 'Cables' },
  { path: 'fuses.F1', label: 'F1 PV fuse', unit: 'A', min: 1, max: 100, step: 1, group: 'Fuses' },
  { path: 'fuses.F2', label: 'F2 CC1 output fuse', unit: 'A', min: 1, max: 100, step: 1, group: 'Fuses' },
  { path: 'fuses.F3', label: 'F3 CC2 output fuse', unit: 'A', min: 1, max: 100, step: 1, group: 'Fuses' },
  { path: 'fuses.F4', label: 'F4 battery fuse', unit: 'A', min: 1, max: 100, step: 1, group: 'Fuses' },
];

export function getPath(obj: unknown, path: string): number {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], obj) as number;
}
export function setPath<T>(obj: T, path: string, value: number): T {
  const out = JSON.parse(JSON.stringify(obj)) as T;
  const keys = path.split('.');
  let o = out as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] as Record<string, unknown>;
  o[keys[keys.length - 1]] = value;
  return out;
}

/** Field and cross-field validation shared by the web form and the API. */
export function validateDesign(d: DesignParams): string[] {
  const errs: string[] = [];
  for (const f of DESIGN_FIELDS) {
    let v: unknown;
    try { v = getPath(d, f.path); } catch { v = undefined; }
    if (typeof v !== 'number' || !Number.isFinite(v)) errs.push(`${f.label}: must be a number`);
    else if (v < f.min || v > f.max) errs.push(`${f.label}: must be between ${f.min} and ${f.max} ${f.unit}`);
  }
  if (!Array.isArray(d.loads) || d.loads.length === 0) errs.push('At least one load is required');
  else {
    const ids = new Set<string>();
    for (const l of d.loads) {
      if (!l.id || ids.has(l.id)) errs.push(`Load id "${l.id}" is missing or duplicated`);
      ids.add(l.id);
      if (!(l.powerW >= 0 && l.powerW <= 2000)) errs.push(`${l.id}: power must be 0-2000 W`);
      for (const [s, e] of l.hours) if (!(s >= 0 && e <= 24 && s < e)) errs.push(`${l.id}: hours must satisfy 0 <= start < end <= 24`);
    }
  }
  const m = d.management, b = d.battery;
  if (!(m.tier3Shed < m.tier2Shed && m.tier2Shed < m.tier1Shed)) errs.push('Shed thresholds must satisfy tier 3 < tier 2 < tier 1');
  if (!(m.criticalSoc < m.tier3Shed)) errs.push('Critical SoC must be below the tier 3 threshold');
  if (m.tier1Shed + m.restoreMargin > 1) errs.push('Tier 1 shed + restore margin must not exceed 100 %');
  if (!(b.lvdCloseV > b.lvdOpenV)) errs.push('LVD1 close voltage must be above its open voltage');
  if (b.recommendedChargeA > b.maxContA) errs.push('Recommended charge current cannot exceed the maximum continuous current');
  if (!(d.cc1.floatV < d.cc1.absorbV)) errs.push('Float voltage must be below absorption voltage');
  if (!(d.wind.cutIn < d.wind.ratedSpeed)) errs.push('Cut-in speed must be below rated speed');
  return errs;
}

/** Build a SimParams from a design and optional scenario overrides. */
export function simParams(design: DesignParams, scenario?: Partial<ScenarioSettings>): SimParams {
  return { design: JSON.parse(JSON.stringify(design)) as DesignParams, scenario: { ...defaultScenario(), ...scenario } };
}
