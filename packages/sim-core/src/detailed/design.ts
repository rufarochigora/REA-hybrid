/**
 * Phase 6b: which DesignParams are inputs of the detailed (circuit-level) engine, and which are not.
 *
 * Before Phase 6b the detailed plant hard-coded load powers, fuse ratings, cable sizes, the dump load, the charger set-points and the PV
 * datasheet, so editing them in the UI changed only the fast (v1) engine. Every numeric design path now has an entry here, and
 * `test/phase6b.test.ts` checks the entries against the built plant: 'honoured' paths must change it, the others must not.
 */
import type { DesignParams } from '../types';
import { DESIGN_FIELDS } from '../params';
import type { Plant } from './faults';

export type DesignUse =
  /** Read when the plant is built (component values, firmware parameters). */
  | 'honoured'
  /** Read every step by the manager / LVD / KPI code. */
  | 'runtime'
  /** Read by the stimulus (weather) layer. */
  | 'stimulus'
  /** Follows from other inputs (shown for information). */
  | 'derived'
  /** Input of the fast (v1) engine or of the sizing checks only; in the detailed engine the quantity is an OUTPUT (emergent) or is not modelled. */
  | 'v1-only';

export interface DesignUseEntry { use: DesignUse; note: string }

const H = (note: string): DesignUseEntry => ({ use: 'honoured', note });
const R = (note: string): DesignUseEntry => ({ use: 'runtime', note });
const S = (note: string): DesignUseEntry => ({ use: 'stimulus', note });
const V = (note: string): DesignUseEntry => ({ use: 'v1-only', note });

export const DESIGN_MAP: Record<string, DesignUseEntry> = {
  'pv.pStcW': { use: 'derived', note: 'Pmax at STC follows from Vmp x Imp of the datasheet points.' },
  'pv.vmp': H('PV datasheet point; the 5-parameter single-diode model is re-extracted (De Soto form).'),
  'pv.imp': H('PV datasheet point.'),
  'pv.voc': H('PV datasheet point; also sets the number of cells in series (Voc / 0.625 V, even).'),
  'pv.isc': H('PV datasheet point.'),
  'pv.tiltDeg': S('Plane-of-array irradiance.'),
  'pv.maxChargeA': V('The detailed charge-current limit is cc1.ratedA (power stage); this v1 limit is not applied.'),
  'cc1.ratedA': H('CC1 power-stage rating and charge-current limit.'),
  'cc1.absorbV': H('CC1 absorption set-point (and the full-charge re-sync threshold of the ESP32).'),
  'cc1.floatV': H('CC1 float set-point.'),
  'wind.ratedW': V('Emergent in the detailed engine (aerodynamics + PMSG + rectifier); only a comparison target.'),
  'wind.ratedSpeed': V('Emergent in the detailed engine; only a comparison target.'),
  'wind.cutIn': H('Calibration requirement: PMSG flux linkage is derived so the rectified open-circuit voltage reaches the battery voltage at this wind speed (loaded TSR 5.5).'),
  'wind.startUp': V('Emergent (static friction vs aerodynamic torque); only a comparison target.'),
  'wind.rotorDiaM': H('Rotor radius; rotor inertia scales as R^5 (geometric similarity, ASSUMED); cut-in speed calibration follows.'),
  'wind.hubHeightM': S('Hub wind speed (shear from the anemometer height).'),
  'wind.cc2Eff': V('Emergent in the detailed engine (rectifier + cable + diode losses); the v1 lumped factor is not used.'),
  'wind.maxChargeA': H('CC2 current limit.'),
  'wind.dumpOhm': H('RD dump resistor.'),
  'wind.dumpRatingW': H('RD dump rating (overload flag and thermal reference).'),
  'wind.brakeTripSpeed': H('CC2 over-speed brake trip wind speed (release 3 m/s lower).'),
  'battery.capacityWh': H('Cell capacity (Wh / nominal voltage).'),
  'battery.nominalV': H('Capacity conversion, nominal voltage at which load powers are defined (resistor, motors).'),
  'battery.dod': V('Sizing checks and the v1 SoC floor only.'),
  'battery.etaDesign': V('Sizing checks only.'),
  'battery.etaC': V('v1 charge efficiency. The detailed pack has a coulombic efficiency of 0.99 plus I2R and polarisation losses; the ESP32 estimator uses 0.99 (firmware constant).'),
  'battery.etaD': V('v1 discharge efficiency; emergent (I2R, polarisation) in the detailed engine.'),
  'battery.internalR': H('Pack resistance: each cell R0 = internalR / cells in series (cell spread applies on top).'),
  'battery.maxContA': R('Stress KPIs (hours above the continuous limit).'),
  'battery.maxPeakA': H('BMS discharge over-current threshold.'),
  'battery.recommendedChargeA': R('Stress KPIs (hours above the recommended charge current).'),
  'battery.bmsOverV': V('Audit finding 2.3.3: 15.6 V is 3.9 V/cell, above the LiFePO4 limit. The detailed BMS uses 3.65 V per cell.'),
  'battery.lvdOpenV': R('LVD1 comparator threshold.'),
  'battery.lvdCloseV': R('LVD1 comparator threshold.'),
  'battery.overTempC': V('v1 alarm flag only; the detailed BMS has its own temperature limits.'),
  'efficiency.temperature': V('v1 derate chain / sizing; emergent (Tcell, Rs, diodes) in the detailed engine.'),
  'efficiency.controller': V('v1 derate chain / sizing; emergent in the detailed engine (CC1 loss budget).'),
  'efficiency.wiring': V('v1 derate chain / sizing; emergent (cable I2R) in the detailed engine.'),
  'efficiency.mismatch': V('v1 derate chain / sizing; emergent in the detailed engine.'),
  'efficiency.psh': V('Sizing checks only.'),
  'efficiency.pshLow': V('Sizing checks only.'),
  'site.latitudeDeg': S('Clear-sky geometry.'),
  'site.altitudeM': S('Air density and clear-sky model.'),
  'site.albedo': S('Ground-reflected irradiance.'),
  'management.tier1Shed': R('ESP32 energy manager (measured SoC estimate).'),
  'management.tier2Shed': R('ESP32 energy manager.'),
  'management.tier3Shed': R('ESP32 energy manager.'),
  'management.criticalSoc': R('ESP32 energy manager.'),
  'management.restoreMargin': R('ESP32 energy manager.'),
  'management.dwellMin': R('ESP32 energy manager.'),
  'cables.pvMm2': H('PV cable section (ampacity ASSUMED 8 A/mm2).'),
  'cables.pvLenM': H('PV cable length (both rails).'),
  'cables.turbineMm2': H('Turbine cable section: sets the generator-to-rectifier resistance (copper 0.0172 ohm mm2/m at 20 C).'),
  'cables.turbineLenM': H('Turbine cable length.'),
  'cables.copperOhmMm2PerM': V('v1 wiring factor; the detailed cables use 0.0172 ohm mm2/m with a 0.00393/K temperature coefficient.'),
  'cables.turbinePhaseA': V('v1 sizing check.'),
  'fuses.F1': H('Fuse rating (I2t model calibrated at 2 x rating).'),
  'fuses.F2': H('Fuse rating.'),
  'fuses.F3': H('Fuse rating.'),
  'fuses.F4': H('Fuse rating.'),
  'fuses.F5': H('Fuse rating.'),
  'fuses.F6': H('Fuse rating.'),
  'fuses.F7': H('Fuse rating.'),
  'fuses.F8': H('Fuse rating.'),
  'fuses.F9': H('Fuse rating (shared by L5 and L6 unless LoadDef.fuse is changed).'),
};
for (const id of ['L1', 'L2', 'L3', 'L4', 'L5', 'L6']) {
  DESIGN_MAP[`loads.${id}.powerW`] = id === 'L2'
    ? H('ESP32 + sensors: DC1 input power = P / 0.85.')
    : id === 'L1' || id === 'L3'
      ? H('Constant-power load (driver / buck), input power = P / 0.88.')
      : id === 'L6'
        ? H('Resistor R = V^2 / P at the nominal battery voltage; power then varies with V^2.')
        : H('DC motor sized to draw P at the nominal battery voltage (fan / pump law); inrush and stall current scale with the rating.');
}

/** Numeric design paths of one design: the UI fields plus fuses, plus every load power by id. */
export function designPaths(d: DesignParams): string[] {
  const paths = new Set<string>(DESIGN_FIELDS.map((f) => f.path));
  for (const id of Object.keys(d.fuses)) paths.add(`fuses.${id}`);
  for (const l of d.loads) paths.add(`loads.${l.id}.powerW`);
  paths.add('site.albedo'); paths.add('cables.copperOhmMm2PerM'); paths.add('cables.turbinePhaseA');
  return [...paths];
}

/** Read/write a numeric design path, where `loads.<id>.powerW` addresses a load by id. */
export function getDesign(d: DesignParams, path: string): number {
  const m = /^loads\.(\w+)\.powerW$/.exec(path);
  if (m) return d.loads.find((l) => l.id === m[1])!.powerW;
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], d) as number;
}
export function setDesign(d: DesignParams, path: string, value: number): void {
  const m = /^loads\.(\w+)\.powerW$/.exec(path);
  if (m) { d.loads.find((l) => l.id === m[1])!.powerW = value; return; }
  const keys = path.split('.');
  let o = d as unknown as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) o = o[k] as Record<string, unknown>;
  o[keys[keys.length - 1]] = value;
}

/** Everything that defines the electrical behaviour of a built plant, as a string (component values and controller parameters). */
export function plantFingerprint(p: Plant): string {
  const r = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(9)) : String(x));
  const parts: string[] = [];
  for (const c of p.c.comps) {
    const o = c as unknown as Record<string, unknown>;
    const nums: Record<string, unknown> = {};
    for (const k of ['rating_A', 'r_ohm', 'rOn_ohm', 'p_W', 'ke', 'k', 'r', 'J', 'len_m', 'area_mm2', 'ampacity_A', 'rd_ohm', 'rating_W', 'rated_A']) if (typeof o[k] === 'number') nums[k] = r(o[k] as number);
    if (o.p && typeof o.p === 'object') for (const [k, v] of Object.entries(o.p as Record<string, unknown>)) if (typeof v === 'number') nums[`p.${k}`] = r(v);
    parts.push(`${c.id}${JSON.stringify(nums)}`);
  }
  const fw = (x: { p: object } | undefined | null) => (x ? JSON.stringify(Object.fromEntries(Object.entries(x.p).map(([k, v]) => [k, typeof v === 'number' ? r(v) : v]))) : '');
  parts.push(fw(p.pv?.fw), fw(p.wt?.fw), fw(p.bms), JSON.stringify(p.fuseOf));
  return parts.join('|');
}
