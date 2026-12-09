import { CONFIGS, defaultParams, PRESETS, runConfigurations, runSimulation, seriesToCsv } from './index';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const get = (k: string, d?: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
if (args.includes('--help')) {
  console.log('Usage: npm run sim -- [--preset clear|cloudy|windy|calm|stress|fault] [--seed 42] [--days 3] [--compare] [--csv out.csv]');
  process.exit(0);
}
const p = defaultParams();
const preset = PRESETS.find((x) => x.id === get('preset'));
if (preset) p.scenario = preset.apply(p.scenario);
p.scenario.seed = Number(get('seed', String(p.scenario.seed)));
if (get('days')) p.scenario.days = Number(get('days'));
p.scenario.stepMin = Number(get('step', '60'));
const fmt = (o: object) => JSON.stringify(o, (_k, v) => (typeof v === 'number' ? +v.toFixed(3) : v), 2);
if (args.includes('--compare')) {
  for (const { config, result } of runConfigurations(p)) console.log(config.name, fmt({ ePv: result.summary.ePv, eWind: result.summary.eWind, lpsp: result.summary.lpsp, essentialOutageHours: result.summary.essentialOutageHours, utilisation: result.summary.utilisation }));
  console.log(CONFIGS.length, 'configurations (SIMULATED)');
} else {
  const r = runSimulation(p);
  console.log(r.disclaimer);
  console.log(fmt(r.summary));
  const out = get('csv');
  if (out) { writeFileSync(out, seriesToCsv(r.series, { seed: r.seed })); console.log('wrote', out); }
}
