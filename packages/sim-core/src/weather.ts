import { Rng, gammaFn, normalCdf } from './prng';
import { clearSkyDailyPsh, clearSkyPoa } from './solar';
import { airDensity } from './params';
import type { SimParams } from './types';

export interface Weather {
  hours: number;
  windHourly: number[];
  noiseHourly: number[];
  dayFactor: number[];
  scaleK: number;
}

export function generateWeather(p: SimParams): Weather {
  const s = p.scenario;
  const nHours = Math.ceil(s.days * 24) + 2;
  const nDays = Math.ceil(s.days) + 1;
  const solarRng = Rng.stream(s.seed, 1);
  const windRng = Rng.stream(s.seed, 2);
  const noiseRng = Rng.stream(s.seed, 3);
  const meanBeta = s.clearnessA / (s.clearnessA + s.clearnessB);
  const midDoy = s.startDayOfYear + s.days / 2;
  const h0 = clearSkyDailyPsh(midDoy, p.design.site.latitudeDeg, p.design.site.altitudeM, p.design.pv.tiltDeg, 180, p.design.site.albedo);
  const scaleK = s.psh / (meanBeta * h0);
  const dayFactor: number[] = [];
  for (let d = 0; d < nDays; d++) dayFactor.push(Math.min(1.05, solarRng.beta(s.clearnessA, s.clearnessB) * scaleK));
  const noiseHourly: number[] = [];
  for (let h = 0; h < nHours; h++) noiseHourly.push(1 + s.irradianceNoise * (noiseRng.uniform() * 2 - 1));
  // Weibull wind with AR(1) Gaussian copula and diurnal factor
  const k = s.weibullK;
  const c = s.windMean / gammaFn(1 + 1 / k);
  const phi = s.windAutocorr;
  const sd = Math.sqrt(1 - phi * phi);
  let z = windRng.normal();
  const windHourly: number[] = [];
  for (let h = 0; h < nHours; h++) {
    z = phi * z + sd * windRng.normal();
    const u = Math.min(0.999999, Math.max(1e-6, normalCdf(z)));
    const w = c * Math.pow(-Math.log(1 - u), 1 / k);
    windHourly.push(w * (1 + s.diurnalAmp * Math.cos((2 * Math.PI * ((h % 24) - 15)) / 24)));
  }
  return { hours: nHours, windHourly, noiseHourly, dayFactor, scaleK };
}

export interface WeatherSample { G: number; gClear: number; Ta: number; v: number; rho: number; hod: number; day: number }

function lerp(arr: number[], x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = arr[Math.min(i, arr.length - 1)];
  const b = arr[Math.min(i + 1, arr.length - 1)];
  return a + (b - a) * f;
}

export function weatherAt(w: Weather, p: SimParams, tMin: number): WeatherSample {
  const s = p.scenario;
  const th = tMin / 60;
  const day = Math.floor(th / 24);
  const hod = th - day * 24;
  const doy = s.startDayOfYear + day;
  const gClear = clearSkyPoa(doy, hod, p.design.site.latitudeDeg, p.design.site.altitudeM, p.design.pv.tiltDeg, 180, p.design.site.albedo);
  let G = gClear * (w.dayFactor[Math.min(day, w.dayFactor.length - 1)] ?? 1) * lerp(w.noiseHourly, th);
  let v = lerp(w.windHourly, th);
  if (s.measured?.irradiance?.length) G = s.measured.irradiance[Math.floor(th) % s.measured.irradiance.length];
  if (s.measured?.wind?.length) v = s.measured.wind[Math.floor(th) % s.measured.wind.length];
  const Ta = s.ambientMeanC + s.ambientSwingC * Math.cos((2 * Math.PI * (hod - 15)) / 24);
  return { G: Math.max(0, G), gClear, Ta, v: Math.max(0, v), rho: airDensity(p.design.site.altitudeM), hod, day };
}
