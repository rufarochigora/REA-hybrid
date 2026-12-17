// Run: npm run build -w packages/sim-core && node scripts/compareEngines.mjs [days]
import * as m from '../packages/sim-core/dist/index.js';
const S = m.default ?? m, days = Number(process.argv[2] ?? 3);
const p = { design: S.defaultDesign(), scenario: { ...S.defaultScenario(), days } };
const a = S.runSimulation(p).summary, b = S.detailed.runDetailed(p).summary, f = (x) => Number(x).toFixed(3);
console.log(`Default scenario, ${days} day(s)\n\n| Energy (Wh) | v1 | detailed |\n|---|---|---|`);
console.log(`| PV delivered | ${f(a.ePv)} | ${f(b.energyWh.pvDelivered)} |\n| Wind delivered | ${f(a.eWind)} | ${f(b.energyWh.windDelivered)} |\n| Loads served | ${f(a.eServed)} | ${f(b.energyWh.loadsConsumed)} |`);
console.log(`\nDetailed closure error ${b.closureRelError.toExponential(2)}, non-converged steps ${b.nonconverged}. Raw v1 summary energies may be in different units; see note.`);
