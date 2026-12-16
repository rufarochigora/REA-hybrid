import type { WtParams } from '../../src/detailed';

/**
 * Time-domain reference: three-phase PMSG (EMF behind Rs + cable + Ls per phase, wye, isolated neutral) feeding an ideal
 * diode bridge (forward drop vf) into a DC voltage source vdc. Diode conduction is resolved exactly by enumerating the
 * 27 states {top, bottom, open}^3 and accepting the first consistent one (preferring the previous state).
 * Returns the cycle-averaged DC current and the mean phase-current RMS.
 */
export function simulateBridge(p: WtParams, omegaM: number, vdc: number, cycles = 24, stepsPerCycle = 4000): { idc: number; iphRms: number } {
  const pp = p.poles / 2;
  const wE = pp * omegaM;
  const epk = wE * p.lambdaF_Wb;
  const R = p.rs_ohm + p.rCable_ohm, L = p.ls_H, vf = p.vf_V;
  const T = (2 * Math.PI) / wE;
  const dt = T / stepsPerCycle;
  const i = [0, 0, 0];
  let prev: number[] = [2, 2, 2]; // 0 top, 1 bottom, 2 open
  const combos: number[][] = [];
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) combos.push([a, b, c]);
  let sumI = 0, sumI2 = 0, n = 0;
  const total = cycles * stepsPerCycle;
  for (let s = 0; s < total; s++) {
    const th = wE * s * dt;
    const e = [epk * Math.sin(th), epk * Math.sin(th - (2 * Math.PI) / 3), epk * Math.sin(th - (4 * Math.PI) / 3)];
    const u = e.map((ek, k) => ek - R * i[k]);
    let chosen: { st: number[]; di: number[] } | null = null;
    const order = [prev, ...combos];
    for (const st of order) {
      const C = [0, 1, 2].filter((k) => st[k] !== 2);
      if (C.length === 1) continue;
      const v = (k: number) => (st[k] === 0 ? vdc + vf : -vf);
      let vn = 0;
      if (C.length >= 2) vn = C.reduce((a, k) => a + u[k] - v(k), 0) / C.length;
      const di = [0, 0, 0];
      let ok = true;
      for (const k of C) {
        di[k] = (u[k] - v(k) - vn) / L;
        if (st[k] === 0 && !(i[k] > 1e-12 || (Math.abs(i[k]) <= 1e-12 && di[k] > 0))) ok = false;
        if (st[k] === 1 && !(i[k] < -1e-12 || (Math.abs(i[k]) <= 1e-12 && di[k] < 0))) ok = false;
      }
      for (let k = 0; k < 3 && ok; k++) {
        if (st[k] !== 2) continue;
        if (Math.abs(i[k]) > 1e-12) { ok = false; break; }
        if (C.length === 0) continue;
        const vt = u[k] - vn;
        if (vt > vdc + vf + 1e-9 || vt < -vf - 1e-9) ok = false;
      }
      if (ok && C.length === 0) {
        // all open: need a neutral potential keeping every terminal inside the band
        const lo = Math.max(...u) - (vdc + vf), hi = Math.min(...u) + vf;
        if (lo > hi + 1e-9) ok = false;
      }
      if (ok) { chosen = { st, di }; break; }
    }
    if (!chosen) chosen = { st: prev, di: [0, 0, 0] };
    for (let k = 0; k < 3; k++) {
      const nxt = i[k] + chosen.di[k] * dt;
      i[k] = (chosen.st[k] === 0 && nxt < 0) || (chosen.st[k] === 1 && nxt > 0) ? 0 : nxt;
    }
    // re-balance numerical drift of the isolated-neutral constraint
    const m = (i[0] + i[1] + i[2]) / 3;
    for (let k = 0; k < 3; k++) if (i[k] !== 0) i[k] -= m;
    prev = chosen.st;
    if (s >= total / 2) { sumI += Math.max(i[0], 0) + Math.max(i[1], 0) + Math.max(i[2], 0); sumI2 += i[0] * i[0]; n++; }
  }
  return { idc: sumI / n, iphRms: Math.sqrt(sumI2 / n) };
}
