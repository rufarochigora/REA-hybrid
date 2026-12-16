/** Print the Phase 6 tables (markdown). Usage: npx tsx scripts/phase6report.ts */
import { defaultParams } from '../src/params';
import { coordinationReport, sharedFuseF9 } from '../src/detailed/coordination';
import { FAULT_CASES, runFaultCase } from '../src/detailed/faultLibrary';
import { runWithKpis } from '../src/detailed/kpi';
import { monteCarlo, tornado } from '../src/detailed/uncertainty';

const ms = (t: number) => (Number.isFinite(t) ? (t < 1 ? `${(t * 1000).toFixed(t < 0.01 ? 1 : 0)} ms` : `${t.toFixed(1)} s`) : 'never');
console.log('## Fault library\n\n| Case | Outcome | Test | Observed |\n|---|---|---|---|');
for (const c of FAULT_CASES) { const r = runFaultCase(c); console.log(`| ${r.title} | ${r.outcome} | ${r.pass ? 'pass' : 'FAIL'} | ${r.checks.filter((x) => x.label !== 'solver converged').map((x) => `${x.label}: ${x.observed}`).join('; ')} |`); }
console.log('\n## Protection coordination (bolted fault, pack at 80 % SoC)\n\n| Fault node | Wiring | R (ohm) | I (A) | Should clear | Clears first | Time | Selective |\n|---|---|---|---|---|---|---|---|');
const low = coordinationReport({ i2tScale: 0.1 });
coordinationReport().forEach((r, i) => console.log(`| ${r.node} | ${r.wiring} | ${r.r_ohm.toFixed(3)} | ${r.i_A.toFixed(0)} | ${r.expected} | ${r.first} | ${ms(r.t_s)} | ${r.selective ? 'yes' : 'NO'}${low[i].selective !== r.selective ? ` (${low[i].selective ? 'yes' : 'NO'} if fuse I2t is 10x lower)` : ''} |`));
console.log('\nF9:', JSON.stringify(sharedFuseF9()));
const p = defaultParams(); Object.assign(p.scenario, { days: 1, initialSoc: 0.5 });
const { result, kpi } = runWithKpis(p);
console.log('\n## KPIs, default design, 1 day\n', JSON.stringify({ ...kpi, stress: undefined }), '\nenergy', JSON.stringify(result.summary.energyWh), '\nstress', JSON.stringify(kpi.stress), '\nnonconv', result.summary.nonconverged, 'closure', result.summary.closureRelError);
const q = defaultParams(); Object.assign(q.scenario, { days: 7, profile: 'stress', initialSoc: 0.5 });
const t0 = Date.now(); const mc = monteCarlo(q, { runs: 200, seed: 1 });
console.log('\n## Monte Carlo (7 d, stress profile, fast engine, 200 runs)', Date.now() - t0, 'ms\n', JSON.stringify({ lpsp: mc.lpsp, finalSoc: mc.finalSoc }));
const tn = tornado(q);
console.log('\n## Tornado\n\nbase', JSON.stringify(tn.base), '\n\n| Parameter | LPSP low / high | Final SoC low / high |\n|---|---|---|');
for (const r of tn.rows) console.log(`| ${r.label} | ${(100 * r.low.lpsp).toFixed(2)} % / ${(100 * r.high.lpsp).toFixed(2)} % | ${(100 * r.low.finalSoc).toFixed(1)} % / ${(100 * r.high.finalSoc).toFixed(1)} % |`);
