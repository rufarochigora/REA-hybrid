import { defaultParams } from '../src/params';
import { DetailedRun, type RunOptions } from '../src/detailed';
const days = Number(process.argv[2] ?? 1), seed = Number(process.argv[3] ?? 0);
const mk = () => { const p = defaultParams(); p.scenario.days = days; if (seed) p.scenario.seed = seed; if (process.argv[4]) p.scenario.initialSoc = Number(process.argv[4]); return p; };
const cfgs: Record<string, RunOptions> = {
  ref1s: { fixedDt_s: 1 },
  A: {},
  B: { dV_ms: 2.5, windActiveMax_s: 10 },
  C: { dV_ms: 4, windActiveMax_s: 15 },
};
let ref: Record<string, number> = {};
for (const [k, o] of Object.entries(cfgs)) {
  const t0 = performance.now(); const r = new DetailedRun(mk(), o).run(); const w = performance.now() - t0; const s = r.summary;
  const e = s.energyWh; const n = r.mean.soc_true.length;
  const row = { pv: e.pvDelivered, wind: e.windDelivered, load: e.loadsConsumed, dump: e.dump, bat: e.batteryNet, soc: r.mean.soc_true[n - 1] * 100 };
  if (k === 'ref1s') ref = row;
  const err = Object.entries(row).map(([a, v]) => `${a} ${(v as number).toFixed(1)}${k === 'ref1s' ? '' : ' (' + (((v as number) - ref[a]) / Math.max(Math.abs(ref[a]), 10) * 100).toFixed(2) + '%)'}`).join(' | ');
  console.log(`${k.padEnd(5)} wall ${(w / 1000).toFixed(1)}s steps ${s.steps} res ${s.maxResidual_A.toExponential(0)} cl ${s.closureRelError.toExponential(0)} || ${err}`);
}
