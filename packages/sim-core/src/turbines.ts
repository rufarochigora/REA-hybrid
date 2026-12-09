import type { ArchetypeDef, ArchetypeId, DesignParams, TurbineSpec } from './types';
import { gammaFn } from './prng';
import { airDensity } from './params';

export const BETZ = 16 / 27;
const RHO_REF = 1.02; // density at which the WT1 curve is assumed (site ~1,400 m)

/** Generic archetypes. ALL NUMBERS ARE ASSUMED typical literature-range values, not manufacturer data. */
export const ARCHETYPES: Record<ArchetypeId, ArchetypeDef> = {
  wt1: { id: 'wt1', name: 'WT1 reference 3-blade HAWT (1.15 m)', cpMax: 0.163, lambdaOpt: 6, width: 5, cutIn: 3.0, rated: 10.5, cutOut: 25, vertical: false, aspectHD: 1, selfStarting: 'yes (start-up 2.0 m/s)', noise: 'medium', directional: true, complexity: 'Medium: yaw/tail, brake relay, tilt-up mast', notes: "The project's default turbine; 100 W rated.", safety: 'Rotating blades at height; guyed tilt-up mast; normally-closed brake K0.' },
  hawt2: { id: 'hawt2', name: '2-blade HAWT', cpMax: 0.34, lambdaOpt: 8, width: 6, cutIn: 3.0, rated: 10.5, cutOut: 25, vertical: false, aspectHD: 1, selfStarting: 'moderate', noise: 'higher', directional: true, complexity: 'Medium: yaw/tail, less material', notes: 'Slightly higher tip-speed ratio, less material.', safety: 'Higher tip speed and noise; blade balance matters; guyed mast.' },
  multiblade: { id: 'multiblade', name: '5-blade / multi-blade HAWT (low-speed)', cpMax: 0.28, lambdaOpt: 2.5, width: 2.2, cutIn: 2.0, rated: 9, cutOut: 20, vertical: false, aspectHD: 1, selfStarting: 'yes (high torque)', noise: 'low', directional: true, complexity: 'Medium: yaw/tail', notes: 'Good at low wind, lower peak Cp.', safety: 'Low tip speed; high thrust loads on mast in storms.' },
  savonius: { id: 'savonius', name: 'Savonius VAWT (drag)', cpMax: 0.18, lambdaOpt: 0.9, width: 1.0, cutIn: 1.5, rated: 9, cutOut: 18, vertical: true, aspectHD: 2, selfStarting: 'yes', noise: 'low', directional: false, complexity: 'Low: no yaw, simple', notes: 'Omnidirectional, low Cp, robust.', safety: 'Low tip speed; large frontal area, bearing loads; mount low.' },
  darrieus: { id: 'darrieus', name: 'Darrieus H-rotor VAWT (lift)', cpMax: 0.3, lambdaOpt: 3.5, width: 3, cutIn: 3.5, rated: 11, cutOut: 25, vertical: true, aspectHD: 1.5, selfStarting: 'poor (may need start-up assist)', noise: 'medium', directional: false, complexity: 'Medium-high: start-up assist, vibration', notes: 'Needs higher wind; vibration.', safety: 'Fatigue and vibration; blade tip speed high; brake required.' },
  helical: { id: 'helical', name: 'Helical (Gorlov-type) VAWT', cpMax: 0.28, lambdaOpt: 3, width: 2.8, cutIn: 2.5, rated: 10, cutOut: 22, vertical: true, aspectHD: 2, selfStarting: 'good', noise: 'low-medium', directional: false, complexity: 'Medium: helical blade fabrication', notes: 'Smoother torque than H-rotor.', safety: 'Complex blade manufacture; brake required; tip speed moderate.' },
};

export interface TurbineModel {
  id: string;
  name: string;
  archetype: string;
  assumed: boolean;
  vertical: boolean;
  rotorDiameterM: number;
  heightM: number;
  sweptAreaM2: number;
  ratedW: number;
  cutIn: number;
  rated: number;
  cutOut: number;
  lambdaOpt: number;
  cpMax: number;
  def: ArchetypeDef;
  /** Turbine electrical output before CC2 (W). */
  power(v: number, rho: number): number;
  /** Rotor angular speed (rad/s) under normal operation. */
  rotorSpeed(v: number): number;
  cp(lambda: number): number;
}

export function cpOfLambda(cpMax: number, lambdaOpt: number, width: number, lambda: number): number {
  const x = (lambda - lambdaOpt) / width;
  return Math.max(0, cpMax * (1 - x * x));
}

function interpCurve(c: { v: number[]; p: number[] }, v: number): number {
  const { v: xs, p: ys } = c;
  if (!xs.length || v < xs[0]) return 0;
  if (v >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 1; i < xs.length; i++) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1] || 1);
  return 0;
}

export function sizeEqualRated(pRated: number, rho: number, cpMax: number, vRated: number, eta: number): number {
  return (2 * pRated) / (rho * cpMax * Math.pow(vRated, 3) * eta);
}

export function buildTurbine(spec: TurbineSpec, design: DesignParams, rho = airDensity(design.site.altitudeM)): TurbineModel {
  const base = spec.archetype === 'custom' ? ARCHETYPES.wt1 : ARCHETYPES[spec.archetype];
  const def: ArchetypeDef = { ...base, ...(spec.overrides ?? {}) };
  const w = design.wind;
  const eta = spec.etaDrive ?? 0.9;
  const A0 = Math.PI * Math.pow(w.rotorDiaM / 2, 2);
  const matchedCutIn = spec.matchSpeeds ? w.cutIn : def.cutIn;
  const matchedRated = spec.matchSpeeds ? w.ratedSpeed : def.rated;
  const cutOut = spec.matchSpeeds ? 25 : def.cutOut;
  const isWt1 = spec.archetype === 'wt1' && !spec.curve && !spec.overrides;

  let A = A0;
  let ratedW = w.ratedW;
  if (!isWt1 && spec.archetype !== 'custom') {
    if (spec.sizing === 'equalRated') A = sizeEqualRated(w.ratedW, rho, def.cpMax, matchedRated, eta);
    else ratedW = Math.min(w.ratedW * 5, eta * 0.5 * rho * A * Math.pow(matchedRated, 3) * def.cpMax);
  }
  const D = def.vertical ? Math.sqrt(A / def.aspectHD) : 2 * Math.sqrt(A / Math.PI);
  const H = def.vertical ? def.aspectHD * D : D;
  const R = D / 2;
  const cpMaxEff = isWt1 ? def.cpMax : def.cpMax;
  const cp = (l: number) => cpOfLambda(cpMaxEff, def.lambdaOpt, def.width, l);

  let power: (v: number, rho: number) => number;
  if (spec.curve && spec.curve.v.length > 1) {
    const c = spec.curve;
    power = (v) => (v >= cutOut ? 0 : interpCurve(c, v));
    ratedW = Math.max(...c.p);
  } else if (isWt1) {
    const ci = matchedCutIn;
    const den = Math.pow(w.ratedSpeed, 3) - Math.pow(ci, 3);
    power = (v, r) => {
      if (v < ci || v >= cutOut) return 0;
      if (v >= w.ratedSpeed) return w.ratedW;
      return Math.min(w.ratedW, (w.ratedW * (Math.pow(v, 3) - Math.pow(ci, 3))) / den * (r / RHO_REF));
    };
  } else {
    const fixedOmega = spec.fixedSpeed ? (def.lambdaOpt * matchedRated) / R : 0;
    power = (v, r) => {
      if (v < matchedCutIn || v >= cutOut || v <= 0) return 0;
      const lambda = spec.fixedSpeed ? (fixedOmega * R) / v : def.lambdaOpt;
      const pm = 0.5 * r * A * Math.pow(v, 3) * cpOfLambda(def.cpMax, def.lambdaOpt, def.width, lambda);
      return Math.min(ratedW, pm * eta);
    };
  }
  const rotorSpeed = (v: number) => {
    if (spec.fixedSpeed) return (def.lambdaOpt * matchedRated) / R;
    return (def.lambdaOpt * Math.max(0, v)) / R;
  };
  return {
    id: spec.archetype === 'custom' ? 'custom' : spec.archetype,
    name: spec.name ?? (spec.archetype === 'custom' ? 'Custom turbine' : def.name),
    archetype: spec.archetype,
    assumed: true,
    vertical: def.vertical,
    rotorDiameterM: D, heightM: H, sweptAreaM2: A, ratedW,
    cutIn: matchedCutIn, rated: matchedRated, cutOut, lambdaOpt: def.lambdaOpt, cpMax: def.cpMax, def,
    power, rotorSpeed, cp,
  };
}

/** Annual-style energy from a Weibull wind distribution (default Rayleigh k=2). Turbine power is before CC2. */
export function weibullEnergy(t: TurbineModel, meanWind: number, rho: number, cc2Eff = 1, k = 2) {
  const c = meanWind / gammaFn(1 + 1 / k);
  const dv = 0.05;
  let meanP = 0;
  for (let v = dv / 2; v < 40; v += dv) {
    const pdf = (k / c) * Math.pow(v / c, k - 1) * Math.exp(-Math.pow(v / c, k));
    meanP += t.power(v, rho) * cc2Eff * pdf * dv;
  }
  const pAbove = Math.exp(-Math.pow(t.cutIn / c, k)) - Math.exp(-Math.pow(t.cutOut / c, k));
  return {
    meanPowerW: meanP,
    annualWh: meanP * 8760,
    capacityFactor: t.ratedW > 0 ? meanP / (t.ratedW * cc2Eff) : 0,
    hoursAboveCutIn: 8760 * pAbove,
  };
}

export function parsePowerCurveCsv(text: string): { v: number[]; p: number[] } {
  const v: number[] = [];
  const p: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split(/[,;\t]/).map((x) => parseFloat(x.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) { v.push(parts[0]); p.push(Math.max(0, parts[1])); }
  }
  const idx = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  return { v: idx.map((i) => v[i]), p: idx.map((i) => p[i]) };
}
