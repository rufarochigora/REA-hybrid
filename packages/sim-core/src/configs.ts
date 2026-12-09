import { runSimulation } from './engine';
import { cloneParams } from './params';
import { airDensity } from './params';
import { buildTurbine, weibullEnergy, type TurbineModel } from './turbines';
import type { RunResult, SimParams, StepRecord, TurbineSpec } from './types';

export interface ConfigDef { id: string; name: string; description: string; pv: boolean; wind: boolean; battery: boolean; management: boolean; extra?: boolean }

export const CONFIGS: ConfigDef[] = [
  { id: 'A', name: 'A: Solar only', description: 'PV1 + CC1 direct to load, no battery.', pv: true, wind: false, battery: false, management: false },
  { id: 'B', name: 'B: Wind only', description: 'WT1 + CC2 direct to load, no battery.', pv: false, wind: true, battery: false, management: false },
  { id: 'C', name: 'C: Solar + wind', description: 'Both sources direct to load, no battery and no management.', pv: true, wind: true, battery: false, management: false },
  { id: 'D', name: 'D: Hybrid + battery', description: 'Both sources and BT1; management OFF (only hardware LVD1 protects).', pv: true, wind: true, battery: true, management: false },
  { id: 'E', name: 'E: Hybrid + battery + management', description: 'As D with the ESP32 load-shedding tiers ON.', pv: true, wind: true, battery: true, management: true },
  { id: 'S', name: 'S: Solar + battery (reference)', description: 'Extra reference, not in the test programme: solar-only WITH battery and management, the baseline of the central research question.', pv: true, wind: false, battery: true, management: true, extra: true },
];

export interface ConfigResult { config: ConfigDef; result: RunResult }

export function runConfigurations(params: SimParams, ids?: string[]): ConfigResult[] {
  return CONFIGS.filter((c) => !ids || ids.includes(c.id)).map((config) => {
    const p = cloneParams(params);
    p.scenario.pvEnabled = config.pv;
    p.scenario.windEnabled = config.wind;
    p.scenario.batteryEnabled = config.battery;
    p.scenario.managementEnabled = config.management;
    return { config, result: runSimulation(p) };
  });
}

export interface TurbineCompareItem {
  spec: TurbineSpec;
  turbine: TurbineModel;
  result: RunResult;
  records?: StepRecord[];
}

/** Same seeded weather, load and PV for every turbine. */
export function runTurbineComparison(params: SimParams, specs: TurbineSpec[], withRecords = false): TurbineCompareItem[] {
  return specs.map((spec) => {
    const p = cloneParams(params);
    p.scenario.turbine = spec;
    const turbine = buildTurbine(spec, p.design);
    const records: StepRecord[] | undefined = withRecords ? [] : undefined;
    const result = runSimulation(p, turbine, records);
    return { spec, turbine, result, records };
  });
}

export const WIND_SWEEP = [3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0];

export function energySweep(turbine: TurbineModel, params: SimParams) {
  const rho = airDensity(params.design.site.altitudeM);
  return WIND_SWEEP.map((m) => ({ mean: m, ...weibullEnergy(turbine, m, rho, params.design.wind.cc2Eff) }));
}
