import type { StepRecord } from './types';

export interface InaChannel { addr: string; name: string; shuntMOhm: number }
export const INA_CHANNELS: InaChannel[] = [
  { addr: '0x40', name: 'PV output (Sh1)', shuntMOhm: 10 },
  { addr: '0x41', name: 'Wind output (Sh2)', shuntMOhm: 5 },
  { addr: '0x42', name: 'Battery, bidirectional (Sh3)', shuntMOhm: 2 },
  { addr: '0x43', name: 'Load (Sh4)', shuntMOhm: 5 },
  { addr: '0x44', name: 'PV panel side (Sh5)', shuntMOhm: 10 },
  { addr: '0x45', name: 'Reference cell, irradiance proxy (Sh6)', shuntMOhm: 100 },
];
const LSB = 2.5e-6;
const FS = 81.92e-3;

/** Quantise a current as an INA226 would: 16-bit shunt voltage, 2.5 uV LSB, +/-81.92 mV full scale. */
export function inaCurrent(trueA: number, shuntMOhm: number): { shuntmV: number; amps: number; lsbmA: number } {
  const r = shuntMOhm / 1000;
  let vs = Math.max(-FS, Math.min(FS, trueA * r));
  vs = Math.round(vs / LSB) * LSB;
  return { shuntmV: vs * 1000, amps: vs / r, lsbmA: (LSB / r) * 1000 };
}

export const TELEMETRY_FIELDS = ['timestamp', 'v_bat', 'i_pv', 'i_wind', 'i_bat', 'i_load', 'i_pv_panel', 'g_ref_wm2', 'v_wind_dc', 'wind_ms', 't_bat', 't_amb', 'soc_est', 'tier', 'k1', 'k2', 'k3', 'lvd'] as const;

/** One simulated 10 s record using the same field names a real ESP32 log would carry. */
export function telemetryRecord(r: StepRecord, startIso = '2026-01-01T00:00:00+02:00'): Record<(typeof TELEMETRY_FIELDS)[number], string | number> {
  const base = new Date(startIso).getTime();
  const v = r.vBat || 12.8;
  const q = (a: number, i: number) => inaCurrent(a, INA_CHANNELS[i].shuntMOhm).amps;
  return {
    timestamp: new Date(base + r.t * 60000).toISOString().replace('Z', '+00:00'),
    v_bat: +v.toFixed(3), i_pv: +q(r.pPv / v, 0).toFixed(3), i_wind: +q(r.pWind / v, 1).toFixed(3), i_bat: +q(r.iBat, 2).toFixed(3),
    i_load: +q(r.pServed / v, 3).toFixed(3), i_pv_panel: +q(r.pvAvail / Math.max(v, 13), 4).toFixed(3),
    g_ref_wm2: Math.round(r.G), v_wind_dc: +(r.pWind > 0 ? v : 0).toFixed(2), wind_ms: +r.v.toFixed(2), t_bat: +r.tBat.toFixed(1), t_amb: +r.Ta.toFixed(1),
    soc_est: +(r.socEst * 100).toFixed(1), tier: r.tier, k1: r.k1, k2: r.k2, k3: r.k3, lvd: r.lvd,
  };
}
