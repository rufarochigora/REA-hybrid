import type { SimParams } from "../src/types";
import { defaultParams } from '../src/params';
import { DetailedRun } from '../src/detailed';
const cases: [string, (p: SimParams) => void, number][] = [
  ['PV only, 1 day', (p) => { p.scenario.windEnabled = false; }, 1],
  ['wind only, 1 day', (p) => { p.scenario.pvEnabled = false; }, 1],
  ['PV+wind default, 1 day', () => {}, 1],
  ['PV+wind default, 7 days', () => {}, 7],
];
const only = process.argv[2] ? Number(process.argv[2]) : -1;
for (const [n, f, d] of cases.filter((_, i) => only < 0 || i === only)) {
  const p = defaultParams(); p.scenario.days = d; f(p);
  const t0 = performance.now(); const r = new DetailedRun(p, {}).run(); const s = r.summary;
  console.log(n.padEnd(26), `wall ${((performance.now() - t0) / 1000).toFixed(2)} s, steps ${s.steps}, meanDt ${s.meanDt_s.toFixed(1)}, res ${s.maxResidual_A.toExponential(0)}, closure ${s.closureRelError.toExponential(0)}, nonconv ${s.nonconverged}`, JSON.stringify(Object.entries(s.limiter).sort((a, b) => b[1] - a[1]).slice(0, 4)));
}
