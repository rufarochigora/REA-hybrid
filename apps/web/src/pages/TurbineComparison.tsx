import { useEffect, useMemo, useState } from 'react';
import { ARCHETYPES, airDensity, buildTurbine, energySweep, parsePowerCurveCsv, runTurbineComparison, type ArchetypeId, type TurbineCompareItem, type TurbineSpec } from '@hybrid/sim-core';
import { Lines } from '../components/Charts';
import { Rotor } from '../components/Rotor';
import Schematic from '../components/Schematic';
import { Assumed, Btn, Card, Note, Num, Page, Sim } from '../components/ui';
import { logEvent } from '../lib/api';
import { useApp } from '../lib/store';
import { download, fmt } from '../lib/util';

const IDS = Object.keys(ARCHETYPES) as ArchetypeId[];
const PAL = ['#0369a1', '#d97706', '#15803d', '#7c3aed'];

export default function TurbineComparison() {
  const { design, scenario } = useApp();
  const [sel, setSel] = useState<ArchetypeId[]>(['wt1', 'savonius', 'darrieus']);
  const [sizing, setSizing] = useState<'equalArea' | 'equalRated'>('equalArea');
  const [match, setMatch] = useState(false);
  const [fixed, setFixed] = useState(false);
  const [wind, setWind] = useState(scenario.windMean);
  const [days, setDays] = useState(3);
  const [curve, setCurve] = useState<TurbineSpec['curve']>();
  const [items, setItems] = useState<TurbineCompareItem[]>([]);
  const [idx, setIdx] = useState(0);
  const [play, setPlay] = useState(false);
  const [full, setFull] = useState(0);

  const specs: TurbineSpec[] = useMemo(() => [
    ...sel.map((a) => ({ archetype: a, sizing, matchSpeeds: match, fixedSpeed: fixed && a !== 'wt1' })),
    ...(curve ? [{ archetype: 'custom' as const, sizing, matchSpeeds: match, curve, name: 'Uploaded power curve' }] : []),
  ], [sel, sizing, match, fixed, curve]);

  const run = () => {
    const p = { design, scenario: { ...scenario, windMean: wind, days, stepMin: 5 } };
    const r = runTurbineComparison(p, specs, true);
    setItems(r); setIdx(0); setFull(0);
  };
  useEffect(() => { if (!play || !items.length) return; const n = items[0].records?.length ?? 0; const t = setInterval(() => setIdx((i) => (i + 4 < n ? i + 4 : 0)), 80); return () => clearInterval(t); }, [play, items]);

  const toggle = (a: ArchetypeId) => setSel((s) => (s.includes(a) ? s.filter((x) => x !== a) : s.length >= 3 ? s : [...s, a]));
  const models = useMemo(() => specs.map((sp) => buildTurbine(sp, design)), [specs, design]);
  const rho = airDensity(design.site.altitudeM);
  const curves = useMemo(() => Array.from({ length: 53 }, (_, i) => { const v = i * 0.5; const o: Record<string, number> = { x: v }; models.forEach((m, k) => { o[`t${k}`] = m.power(v, rho) * design.wind.cc2Eff; }); return o; }), [models, rho, design]);
  const cps = useMemo(() => Array.from({ length: 61 }, (_, i) => { const l = i * 0.2; const o: Record<string, number> = { x: +l.toFixed(1) }; models.forEach((m, k) => { o[`t${k}`] = m.cp(l); }); return o; }), [models]);
  const sweeps = useMemo(() => models.map((m) => energySweep(m, { design, scenario })), [models, design, scenario]);
  const energyRows = useMemo(() => sweeps[0]?.map((_, j) => { const o: Record<string, number> = { x: sweeps[0][j].mean }; sweeps.forEach((sw, k) => { o[`t${k}`] = sw[j].annualWh / 1000; o[`c${k}`] = sw[j].capacityFactor * 100; o[`h${k}`] = sw[j].hoursAboveCutIn; }); return o; }) ?? [], [sweeps]);
  const names = models.map((m) => m.name);
  const lines = (pref = 't') => models.map((_, k) => ({ key: `${pref}${k}`, name: names[k], color: PAL[k % PAL.length] }));
  const n = items[0]?.records?.length ?? 0;

  const csv = () => {
    const head = 'turbine,diameter_m,swept_area_m2,rated_W,cut_in,cut_out,E_wind_Wh,CF_wind,E_pv_Wh,LPSP,essential_outage_h,dumped_Wh';
    const rows = items.map((it) => [it.turbine.name, it.turbine.rotorDiameterM.toFixed(3), it.turbine.sweptAreaM2.toFixed(3), it.turbine.ratedW.toFixed(1), it.turbine.cutIn, it.turbine.cutOut, it.result.summary.eWind.toFixed(1), it.result.summary.cfWind.toFixed(4), it.result.summary.ePv.toFixed(1), it.result.summary.lpsp.toFixed(4), it.result.summary.essentialOutageHours.toFixed(2), it.result.summary.eDump.toFixed(1)].join(','));
    download('simulated-turbine-comparison.csv', `# SIMULATION, assumed turbine parameters\n${head}\n${rows.join('\n')}`);
    logEvent('export.csv', { kind: 'turbine-comparison' });
  };

  return (
    <Page title="Turbine Comparison" subtitle={<>Compare up to three turbine types on the <b>same seeded weather, PV and load</b>. Archetype parameters are generic literature-range values (<Assumed />): replace them with measured power curves when you have them. Results are <Sim />.</>}>
      <Card title="Choose turbines and rules">
        <div className="flex flex-wrap gap-4">
          {IDS.map((a) => <label key={a} className="text-sm flex items-center gap-1.5"><input type="checkbox" checked={sel.includes(a)} onChange={() => toggle(a)} />{ARCHETYPES[a].name}</label>)}
        </div>
        <div className="grid md:grid-cols-4 gap-3 mt-3 items-end">
          <label className="text-sm flex flex-col">Sizing rule
            <select value={sizing} onChange={(e) => setSizing(e.target.value as 'equalArea' | 'equalRated')}><option value="equalArea">Equal swept area (1.039 m²)</option><option value="equalRated">Equal rated power (100 W)</option></select>
          </label>
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={match} onChange={(e) => setMatch(e.target.checked)} />Match cut-in / rated / cut-out to WT1</label>
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />Fixed rotor speed (no MPPT)</label>
          <Num label="Mean wind at hub" unit="m/s" value={wind} min={1} max={12} step={0.5} onChange={setWind} />
          <Num label="Days" value={days} min={1} max={14} onChange={setDays} />
          <label className="text-sm flex flex-col md:col-span-2">Upload a measured power curve (CSV: wind m/s, power W)
            <input type="file" accept=".csv,.txt" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const c = parsePowerCurveCsv(await f.text()); setCurve(c.v.length > 1 ? c : undefined); } }} />
          </label>
          <div className="flex gap-2"><Btn kind="primary" onClick={run}>Run comparison</Btn>{items.length > 0 && <Btn onClick={csv}>Export CSV</Btn>}{items.length > 0 && <Btn onClick={() => { logEvent('export.print'); window.print(); }}>Print / PDF</Btn>}</div>
        </div>
        {curve && <p className="text-sm mt-2 text-teal-800 dark:text-teal-300">Uploaded curve in use: this turbine is no longer marked assumed.</p>}
        {match && <Note>Matched speeds isolate the effect of rotor type: only Cp(λ), sizing and noise/complexity differ.</Note>}
      </Card>

      {items.length > 0 && (<>
        <Card title="Rotors to scale and live operating state">
          <div className="flex items-center gap-3 mb-3 no-print">
            <Btn onClick={() => setPlay(!play)}>{play ? 'Pause' : 'Play'}</Btn>
            <input className="flex-1" type="range" min={0} max={Math.max(0, n - 1)} value={idx} onChange={(e) => { setPlay(false); setIdx(Number(e.target.value)); }} aria-label="Timeline" />
            <span className="text-sm w-32 text-right">day {((items[0].records?.[idx]?.t ?? 0) / 1440 + 1).toFixed(1)}</span>
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            {items.map((it, k) => { const r = it.records?.[idx]; return (
              <div key={k} className="card p-3" style={{ borderColor: PAL[k % PAL.length] }}>
                <div className="font-semibold text-sm">{it.turbine.name}</div>
                <svg viewBox="-120 -110 240 240" className="w-full h-48" role="img" aria-label={`${it.turbine.name} rotor drawn to scale`}>
                  <Rotor archetype={it.turbine.archetype as ArchetypeId} diameterM={it.turbine.rotorDiameterM} rpm={r?.rotorRpm ?? 0} braked={!!r?.k0} heightM={it.turbine.vertical ? it.turbine.heightM : undefined} />
                </svg>
                <div className="text-xs grid grid-cols-2 gap-x-2">
                  <span>wind {fmt(r?.v ?? 0)} m/s</span><span>{fmt(r?.rotorRpm ?? 0, 0)} rpm</span>
                  <span>avail {fmt(r?.windAvail ?? 0)} W</span><span>to bus {fmt(r?.pWind ?? 0)} W</span>
                  <span>D {fmt(it.turbine.rotorDiameterM, 2)} m</span><span>A {fmt(it.turbine.sweptAreaM2, 2)} m²</span>
                </div>
              </div>); })}
          </div>
          <div className="mt-3 no-print"><label className="text-sm">Full system schematic for: <select value={full} onChange={(e) => setFull(Number(e.target.value))}>{items.map((it, k) => <option key={k} value={k}>{it.turbine.name}</option>)}</select></label></div>
          <Schematic rec={items[full].records?.[idx] ?? null} design={design} turbine={items[full].turbine} label={items[full].turbine.name} />
        </Card>

        <Card title="System-level results (same weather, PV, load)">
          <div className="overflow-x-auto"><table className="t"><thead><tr><th>Turbine</th><th>Rotor D (m)</th><th>Rated W</th><th>Cut-in / rated / cut-out</th><th>E_wind Wh</th><th>Wind CF</th><th>Wind share</th><th>LPSP</th><th>Essential outage h</th><th>Dumped Wh</th><th>Measured</th></tr></thead><tbody>
            {items.map((it, k) => (<tr key={k}><td style={{ color: PAL[k % PAL.length] }}>{it.turbine.name}</td><td>{fmt(it.turbine.rotorDiameterM, 2)}</td><td>{fmt(it.turbine.ratedW, 0)}</td><td>{it.turbine.cutIn} / {it.turbine.rated} / {it.turbine.cutOut}</td><td>{fmt(it.result.summary.eWind, 0)}</td><td>{fmt(it.result.summary.cfWind * 100)} %</td><td>{fmt(it.result.summary.windShare * 100, 0)} %</td><td>{fmt(it.result.summary.lpsp, 3)}</td><td>{fmt(it.result.summary.essentialOutageHours)}</td><td>{fmt(it.result.summary.eDump, 0)}</td><td className="muted">____</td></tr>))}
          </tbody></table></div>
        </Card>
      </>)}

      <div className="grid lg:grid-cols-2 gap-4">
        <Card><Lines title="Power curves (delivered to bus after CC2)" unit="W" data={curves} xFmt={(v) => `${v} m/s`} lines={lines()} /></Card>
        <Card><Lines title="Power coefficient Cp vs tip-speed ratio λ (Betz limit 0.593)" data={cps} lines={lines()} domain={[0, 0.6]} /></Card>
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Card><Lines title="Annual energy vs mean wind (Weibull k = 2)" unit="kWh/yr" data={energyRows} xFmt={(v) => `${v} m/s`} lines={lines()} /></Card>
        <Card><Lines title="Capacity factor vs mean wind" unit="%" data={energyRows} xFmt={(v) => `${v} m/s`} lines={lines('c')} /></Card>
        <Card><Lines title="Hours per year above cut-in" unit="h" data={energyRows} xFmt={(v) => `${v} m/s`} lines={lines('h')} /></Card>
      </div>

      <Card title="Qualitative trade-offs (assumed, literature-range)">
        <div className="overflow-x-auto"><table className="t"><thead><tr><th>Type</th><th>Cp max</th><th>λ opt</th><th>Cut-in</th><th>Self-start</th><th>Noise</th><th>Directional</th><th>Complexity</th><th>Safety / structural notes</th></tr></thead><tbody>
          {IDS.map((a) => { const d = ARCHETYPES[a]; return <tr key={a}><td>{d.name}</td><td>{d.cpMax}</td><td>{d.lambdaOpt}</td><td>{d.cutIn} m/s</td><td>{d.selfStarting}</td><td>{d.noise}</td><td>{d.directional ? 'needs yaw/tail' : 'omnidirectional'}</td><td>{d.complexity}</td><td>{d.safety}</td></tr>; })}
        </tbody></table></div>
        <p className="muted text-xs mt-2">Betz limit 16/27 = 0.593 caps every Cp. Equal-area vs equal-rated sizing changes who wins: switch the sizing rule above and re-run to see it.</p>
      </Card>
    </Page>
  );
}
