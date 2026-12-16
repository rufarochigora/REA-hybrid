/**
 * Lumped lightning-surge estimate on the PV or wind line (the MNA plant has no L/C or earth network, so a microsecond surge
 * cannot be circuit-solved honestly). Combination-wave-like source (IEC 61000-4-5 form, to be verified): open-circuit peak Voc behind
 * Rs; 8/20-type current i(t) = k (t/tau)^3 exp(-t/tau) normalised to its peak. No wave propagation or earth-potential rise. ALL ASSUMED.
 */
export interface SurgeParams { voc_V: number; rs_ohm: number; spd: null | { clamp_V: number; iMax_A: number; eMax_J: number }; portWithstand_V: number }
export const defaultSurge = (withSpd: boolean): SurgeParams => ({ voc_V: 2000, rs_ohm: 2, spd: withSpd ? { clamp_V: 40, iMax_A: 2000, eMax_J: 20 } : null, portWithstand_V: 60 });
export interface SurgeResult { vPort_V: number; iSpd_A: number; eSpd_J: number; portDamaged: boolean; spdDamaged: boolean }

export function surgeResponse(s: SurgeParams): SurgeResult {
  if (!s.spd) return { vPort_V: s.voc_V, iSpd_A: 0, eSpd_J: 0, portDamaged: s.voc_V > s.portWithstand_V, spdDamaged: false };
  const iPk = Math.max(0, (s.voc_V - s.spd.clamp_V) / s.rs_ohm);
  const tau = 3.9e-6, h = 1e-8;
  let e = 0;
  for (let t = 0; t < 100e-6; t += h) { const x = t / tau; e += s.spd.clamp_V * iPk * (x / 3) ** 3 * Math.exp(3 - x) * h; }
  return { vPort_V: Math.min(s.voc_V, s.spd.clamp_V), iSpd_A: iPk, eSpd_J: e, portDamaged: Math.min(s.voc_V, s.spd.clamp_V) > s.portWithstand_V, spdDamaged: iPk > s.spd.iMax_A || e > s.spd.eMax_J };
}
