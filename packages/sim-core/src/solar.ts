/** Meinel clear-sky model on a tilted plane (assumed) and the PV power model. */
const D2R = Math.PI / 180;

export interface SunGeom { cosZenith: number; cosIncidence: number; }

export function sunGeometry(doy: number, hourSolar: number, latSouthDeg: number, tiltDeg: number, azimuthDeg: number): SunGeom {
  const phi = -latSouthDeg * D2R; // southern hemisphere: negative latitude
  const dec = 23.45 * D2R * Math.sin(2 * Math.PI * (284 + doy) / 365);
  const w = 15 * (hourSolar - 12) * D2R;
  const beta = tiltDeg * D2R;
  const gamma = azimuthDeg * D2R; // 0 = towards the equator-side reference of Duffie & Beckman, 180 = north in the SH
  const cosZ = Math.sin(dec) * Math.sin(phi) + Math.cos(dec) * Math.cos(phi) * Math.cos(w);
  const cosI =
    Math.sin(dec) * Math.sin(phi) * Math.cos(beta) -
    Math.sin(dec) * Math.cos(phi) * Math.sin(beta) * Math.cos(gamma) +
    Math.cos(dec) * Math.cos(phi) * Math.cos(beta) * Math.cos(w) +
    Math.cos(dec) * Math.sin(phi) * Math.sin(beta) * Math.cos(gamma) * Math.cos(w) +
    Math.cos(dec) * Math.sin(beta) * Math.sin(gamma) * Math.sin(w);
  return { cosZenith: cosZ, cosIncidence: cosI };
}

/** Clear-sky plane-of-array irradiance (W/m2): Meinel beam + isotropic diffuse + ground reflection. */
export function clearSkyPoa(doy: number, hourSolar: number, latSouthDeg: number, altM: number, tiltDeg: number, azimuthDeg: number, albedo: number): number {
  const { cosZenith, cosIncidence } = sunGeometry(doy, hourSolar, latSouthDeg, tiltDeg, azimuthDeg);
  if (cosZenith <= 0.02) return 0;
  const am = 1 / cosZenith;
  const h = altM / 1000;
  const dni = 1353 * ((1 - 0.14 * h) * Math.pow(0.7, Math.pow(am, 0.678)) + 0.14 * h);
  const dhi = 0.1 * dni;
  const ghi = dni * cosZenith + dhi;
  const beta = tiltDeg * D2R;
  const beam = dni * Math.max(0, cosIncidence);
  const diff = dhi * (1 + Math.cos(beta)) / 2;
  const refl = albedo * ghi * (1 - Math.cos(beta)) / 2;
  return beam + diff + refl;
}

/** Clear-sky daily plane-of-array insolation in kWh/m2 (= peak sun hours of a clear day). */
export function clearSkyDailyPsh(doy: number, latSouthDeg: number, altM: number, tiltDeg: number, azimuthDeg: number, albedo: number): number {
  let sum = 0;
  for (let i = 0; i < 96; i++) sum += clearSkyPoa(doy, (i + 0.5) / 4, latSouthDeg, altM, tiltDeg, azimuthDeg, albedo) * 0.25;
  return sum / 1000;
}

/** PV power from cell temperature: P = Pstc*(G/1000)*[1-0.004(Tc-25)]*0.97*0.96*0.98. */
export function pvPowerCell(pStc: number, G: number, Tc: number): number {
  if (G <= 0) return 0;
  return Math.max(0, pStc * (G / 1000) * (1 - 0.004 * (Tc - 25)) * 0.97 * 0.96 * 0.98);
}
/** PV power from ambient temperature, Tc = Ta + 0.03*G. */
export function pvPower(pStc: number, G: number, Ta: number): number {
  return pvPowerCell(pStc, G, Ta + 0.03 * G);
}
