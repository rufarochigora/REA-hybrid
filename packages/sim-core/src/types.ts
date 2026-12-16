export const DISCLAIMER =
  'SIMULATION: all values are modelled, not measured. Assumed parameters (turbine curve, clearness distribution, wind statistics, battery voltage curve) are marked "assumed" until replaced by measured data. The ESP32 energy manager is outside all protection paths. Not a certified design or grid-compliance tool.';

export type ProfileId = 'baseline' | 'stress' | 'essential' | 'custom';
export type ArchetypeId = 'wt1' | 'hawt2' | 'multiblade' | 'savonius' | 'darrieus' | 'helical';

export interface LoadDef {
  id: string;
  name: string;
  powerW: number;
  cls: 'essential' | 'controllable';
  /** Operating windows in hours of the day [start, end). */
  hours: [number, number][];
  profiles: ProfileId[];
  /** 1 = first to shed (tier 1) ... 0 = never shed by software. */
  shedTier: number;
  relay: 'K1' | 'K2' | 'K3' | null;
  fuse: string;
  /** Supplied upstream of LVD1 (ESP32 + sensors). */
  upstreamOfLvd?: boolean;
  /** Dispatch priority, lower served first. */
  priority: number;
}

export interface DesignParams {
  pv: { pStcW: number; vmp: number; imp: number; voc: number; isc: number; tiltDeg: number; maxChargeA: number };
  cc1: { ratedA: number; absorbV: number; floatV: number };
  wind: {
    ratedW: number; ratedSpeed: number; cutIn: number; startUp: number; rotorDiaM: number; hubHeightM: number;
    cc2Eff: number; maxChargeA: number; dumpOhm: number; dumpRatingW: number; brakeTripSpeed: number;
  };
  battery: {
    capacityWh: number; nominalV: number; dod: number; etaDesign: number; etaC: number; etaD: number;
    internalR: number; maxContA: number; maxPeakA: number; recommendedChargeA: number; bmsOverV: number;
    lvdOpenV: number; lvdCloseV: number; overTempC: number; deepSleepSoc: number;
  };
  efficiency: { temperature: number; controller: number; wiring: number; mismatch: number; psh: number; pshLow: number };
  site: { latitudeDeg: number; altitudeM: number; albedo: number };
  management: {
    tier1Shed: number; tier2Shed: number; tier3Shed: number; criticalSoc: number;
    restoreMargin: number; dwellMin: number; resyncMin: number;
  };
  cables: { pvMm2: number; pvLenM: number; turbineMm2: number; turbineLenM: number; copperOhmMm2PerM: number; turbinePhaseA: number };
  fuses: Record<string, number>;
  loads: LoadDef[];
}

export type FaultType =
  | 'batteryDisconnected' | 'cc1Failure' | 'cc2Failure' | 'overspeed' | 'pvShading' | 'sensorOffset'
  | 'commsLoss' | 'batteryOverTemp';

export interface Fault {
  type: FaultType;
  startHour: number;
  endHour: number;
  /** pvShading: fraction lost (0-1). sensorOffset: amps. */
  magnitude?: number;
}

export interface Controls {
  s1: boolean; s2: boolean; s3: boolean; s4: boolean; swB: boolean;
  loadOverride: Record<string, 'auto' | 'on' | 'off'>;
}

export interface TurbineSpec {
  archetype: ArchetypeId | 'custom';
  sizing: 'equalArea' | 'equalRated';
  matchSpeeds: boolean;
  fixedSpeed?: boolean;
  etaDrive?: number;
  name?: string;
  overrides?: Partial<ArchetypeDef>;
  /** Measured or user power curve (wind speed vs turbine electrical power before CC2). */
  curve?: { v: number[]; p: number[] };
}

export interface ArchetypeDef {
  id: ArchetypeId;
  name: string;
  cpMax: number;
  lambdaOpt: number;
  width: number;
  cutIn: number;
  rated: number;
  cutOut: number;
  vertical: boolean;
  aspectHD: number;
  selfStarting: string;
  noise: string;
  directional: boolean;
  complexity: string;
  notes: string;
  safety: string;
}

export interface ScenarioSettings {
  name?: string;
  seed: number;
  days: number;
  stepMin: number;
  startDayOfYear: number;
  psh: number;
  clearnessA: number;
  clearnessB: number;
  windMean: number;
  weibullK: number;
  windAutocorr: number;
  diurnalAmp: number;
  ambientMeanC: number;
  ambientSwingC: number;
  irradianceNoise: number;
  profile: ProfileId;
  managementEnabled: boolean;
  pvEnabled: boolean;
  windEnabled: boolean;
  batteryEnabled: boolean;
  initialSoc: number;
  turbine: TurbineSpec;
  faults: Fault[];
  controls: Controls;
  /** Optional measured series (cycled, linearly interpolated by the detailed engine). `intervalS` defaults to 3600 (hourly). */
  measured?: { irradiance?: number[]; wind?: number[]; intervalS?: number };
  /** Detailed-engine stimulus options (all optional; see detailed/stimulus.ts for defaults and provenance). */
  stimulus?: StimulusSettings;
}

export interface StimulusSettings {
  /** Longitudinal turbulence intensity sigma_u / U at hub height (default 0.20). */
  turbulenceIntensity?: number;
  /** Poisson rate of IEC-EOG-shaped gusts per hour while U > 3 m/s (default 0.3). */
  gustRatePerH?: number;
  /** Seasonal amplitude of the daily-mean ambient temperature, K, southern hemisphere (warmest mid-January) (default 3.5). */
  seasonalAmpC?: number;
  /** Extra night-time cooling for cold-night scenarios, K (default 0). */
  coldNightOffsetC?: number;
  /** Anemometer height above ground, m (default = hub height, so no shear correction) and power-law shear exponent (default 0.2). */
  anemometerHeightM?: number;
  shearAlpha?: number;
}

export interface SimParams {
  design: DesignParams;
  scenario: ScenarioSettings;
}

/** One simulation step. Everything numeric unless noted. Power in W, energy in Wh, SoC as fraction 0-1. */
export interface StepRecord {
  t: number; // minutes since start (step start)
  hod: number; // hour of day at step middle
  day: number;
  G: number; gClear: number; Ta: number; v: number;
  pvAvail: number; pPv: number; windAvail: number; pWind: number; pGen: number;
  pDump: number; pCurt: number;
  pDemand: number; pServed: number; pShed: number; pUnserved: number;
  pBat: number; iBat: number; vBat: number; tBat: number;
  socTrue: number; socEst: number;
  rotorRpm: number;
  k0: number; k1: number; k2: number; k3: number; lvd: number; rd: number;
  tier: number; genClass: number; aTemp: number; aCurr: number;
  /** 0 none, 1 shed event, 2 restore event, 3 change blocked by dwell */
  mgmtAction: number;
  resync: number;
  faultActive: number;
  demand: Record<string, number>;
  served: Record<string, number>;
  loadState: Record<string, LoadState>;
  isolators: { s1: boolean; s2: boolean; s3: boolean; s4: boolean; swB: boolean };
}

export type LoadState = 'on' | 'idle' | 'shed' | 'relay' | 'lvd' | 'unserved' | 'dead';

export interface Summary {
  hours: number;
  ePv: number; eWind: number; eGen: number; windShare: number;
  eDemand: number; eServed: number; eUnserved: number; eShed: number; eInvoluntary: number;
  lpsp: number; lpspEssential: number; essentialOutageHours: number;
  eCurt: number; eDump: number; utilisation: number;
  eDirect: number; eChg: number; eDis: number;
  batteryThroughputAh: number; equivalentCycles: number; roundTripEff: number;
  shedEvents: number; lvdEvents: number; autonomyDays: number;
  cfPv: number; cfWind: number; chargeExceedHours: number; chargeExceedSteps: number;
  minSoc: number; finalSoc: number; maxSocEstError: number; resyncEvents: number;
  conservationGen: number; conservationServed: number;
}

export type Series = Record<string, number[]>;

export interface RunResult {
  disclaimer: string;
  simulated: true;
  seed: number;
  params: SimParams;
  turbineName: string;
  summary: Summary;
  series: Series;
}
