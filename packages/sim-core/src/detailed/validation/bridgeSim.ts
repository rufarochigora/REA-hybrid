/**
 * Time-domain reference for a three-phase wye source (EMF behind R and L per phase, isolated neutral) feeding an ideal diode
 * bridge into a DC voltage vTot (= Vdc + 2 Vf: the clamp potentials differ by vTot, the common offset only shifts the neutral).
 * Conduction is resolved exactly by enumerating the 27 states {top, bottom, open}^3 and accepting the first consistent one
 * (preferring the previous state). Used to generate and to validate the rectifier map; never called in the solver loop.
 */
export interface BridgeResult { idc: number; iphRms: number; kcu: number }

export function simulateBridgeRaw(epk: number, wE: number, R: number, L: number, vTot: number, cycles = 16, stepsPerCycle = 2000): BridgeResult {
  const T = (2 * Math.PI) / wE;
  const dt = T / stepsPerCycle;
  const i = [0, 0, 0];
  let prev: number[] = [2, 2, 2]; // 0 top, 1 bottom, 2 open
  const combos: number[][] = [];
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) combos.push([a, b, c]);
  let sumI = 0, sumI2 = 0, n = 0;
  const total = cycles * stepsPerCycle;
  const half = vTot / 2; // symmetric clamp potentials +/- vTot/2 about the mid level
  for (let s = 0; s < total; s++) {
    const th = wE * s * dt;
    const e = [epk * Math.sin(th), epk * Math.sin(th - (2 * Math.PI) / 3), epk * Math.sin(th - (4 * Math.PI) / 3)];
    const u = [e[0] - R * i[0], e[1] - R * i[1], e[2] - R * i[2]];
    let chosen: { st: number[]; di: number[] } | null = null;
    for (let oi = -1; oi < combos.length; oi++) {
      const st = oi < 0 ? prev : combos[oi];
      let nC = 0;
      for (let k = 0; k < 3; k++) if (st[k] !== 2) nC++;
      if (nC === 1) continue;
      const vk = (k: number) => (st[k] === 0 ? half : -half);
      let vn = 0;
      if (nC >= 2) { let acc = 0; for (let k = 0; k < 3; k++) if (st[k] !== 2) acc += u[k] - vk(k); vn = acc / nC; }
      const di = [0, 0, 0];
      let ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        if (st[k] === 2) continue;
        di[k] = (u[k] - vk(k) - vn) / L;
        if (st[k] === 0 && !(i[k] > 1e-12 || (Math.abs(i[k]) <= 1e-12 && di[k] > 0))) ok = false;
        if (st[k] === 1 && !(i[k] < -1e-12 || (Math.abs(i[k]) <= 1e-12 && di[k] < 0))) ok = false;
      }
      for (let k = 0; k < 3 && ok; k++) {
        if (st[k] !== 2) continue;
        if (Math.abs(i[k]) > 1e-12) { ok = false; break; }
        if (nC === 0) continue;
        const vt = u[k] - vn;
        if (vt > half + 1e-9 || vt < -half - 1e-9) ok = false;
      }
      if (ok && nC === 0) {
        const lo = Math.max(u[0], u[1], u[2]) - half, hi = Math.min(u[0], u[1], u[2]) + half;
        if (lo > hi + 1e-9) ok = false;
      }
      if (ok) { chosen = { st, di }; break; }
    }
    if (!chosen) chosen = { st: prev, di: [0, 0, 0] };
    for (let k = 0; k < 3; k++) {
      const nxt = i[k] + chosen.di[k] * dt;
      i[k] = (chosen.st[k] === 0 && nxt < 0) || (chosen.st[k] === 1 && nxt > 0) ? 0 : nxt;
    }
    const m = (i[0] + i[1] + i[2]) / 3;
    for (let k = 0; k < 3; k++) if (i[k] !== 0) i[k] -= m;
    prev = chosen.st;
    if (s >= total / 2) { sumI += Math.max(i[0], 0) + Math.max(i[1], 0) + Math.max(i[2], 0); sumI2 += (i[0] * i[0] + i[1] * i[1] + i[2] * i[2]) / 3; n++; }
  }
  const idc = sumI / n, ms = sumI2 / n;
  return { idc, iphRms: Math.sqrt(ms), kcu: idc > 1e-9 ? (3 * ms) / (idc * idc) : 2 };
}
