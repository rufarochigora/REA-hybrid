import { useMemo, useState } from 'react';
import { CONFIGS, runConfigurations, runSimulation, seriesToCsv, type ConfigResult, type RunResult, type Summary } from '@hybrid/sim-core';
import { Areas, Bars, Lines, Scatter2 } from '../components/Charts';
import { Btn, Card, Note, Page, Sim, Stat } from '../components/ui';
import { logEvent } from '../lib/api';
import { useApp } from '../lib/store';
import { COLORS, download, downsample, fmt } from '../lib/util';

export default function Analysis() {
  const { design, scenario, lastRun, setLastRun } = useApp();
  const [cmp, setCmp] = useState<ConfigResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run: RunResult | null = lastRun;
  const s = run?.summary;
  const stepMin = run?.params.scenario.stepMin ?? 60;
  const xd = (v: number) => `${((v * stepMin) / 1440).toFixed(1)} d`;

  const data = useMemo(() => (run ? downsample(run.series, ['pPv', 'pWind', 'pServed', 'pCurt', 'pDump', 'pShed', 'pUnserved', 'socTrue', 'socEst', 'vBat', 'iBat', 'G', 'v', 'tier'], 700).map((r) => ({ ...r, soc: r.socTrue * 100, est: r.socEst * 100 })) : []), [run]);
  const daily = useMemo(() => {
    if (!run) return [];
    const per = Math.round(1440 / stepMin);
    const out: Record<string, number>[] = [];
    const dtH = stepMin / 60;
    for (let d = 0; d * per < run.series.pPv.length; d++) {
      const sl = (k: string) => run.series[k].slice(d * per, (d + 1) * per).reduce((a, b) => a + b, 0) * dtH;
      out.push({ day: d + 1, PV: sl('pPv'), Wind: sl('pWind'), Load: sl('pServed'), Unserved: sl('pUnserved') + sl('pShed') });
    }
    return out;
  }, [run, stepMin]);
  const hist = useMemo(() => {
    if (!run) return [];
    const bins = new Array(16).fill(0) as number[];
    for (const v of run.series.v) bins[Math.min(15, Math.floor(v))]++;
    return bins.map((c, i) => ({ bin: `${i}-${i + 1}`, share: (100 * c) / run.series.v.length }));
  }, [run]);
  const pts = useMemo(() => (run ? run.series.v.map((v, i) => ({ x: v, y: run.series.windAvail[i] })).filter((_, i) => i % Math.ceil(run.series.v.length / 800) === 0) : []), [run]);

  const doRun = () => { const r = runSimulation({ design, scenario }); setLastRun(r); };
  const doCmp = () => { setBusy(true); setTimeout(() => { setCmp(runConfigurations({ design, scenario: { ...scenario, stepMin: Math.max(scenario.stepMin, 5) } })); setBusy(false); }, 20); };
  const csv = () => { if (!run) return; download(`simulated-run-seed${run.seed}.csv`, seriesToCsv(run.series, { seed: run.seed, name: run.params.scenario.name })); logEvent('export.csv', { seed: run.seed }); };

  const row = (label: string, f: (x: Summary) => string) => (<tr key={label}><td>{label}</td><td>{s ? f(s) : '–'}</td><td className="muted">____ measured</td></tr>);

  return (
    <Page title="Analysis" subtitle={<>Post-run charts and indicators. Every number here is <Sim />; the right-hand column is left blank for measured values from the hardware tests.</>}>
      {!run && <Card><p className="text-sm mb-3">No run yet. Run one from the Scenario Builder, or run the current scenario now.</p><Btn kind="primary" onClick={doRun}>Run current scenario</Btn></Card>}
      {run && s && (<>
        <Card>
          <div className="flex flex-wrap gap-2 items-center no-print">
            <Btn onClick={csv}>Export CSV (simulated)</Btn>
            <Btn onClick={() => { logEvent('export.print'); window.print(); }}>Print / save as PDF</Btn>
            <Btn onClick={doRun}>Re-run current scenario</Btn>
            <span className="muted text-sm">Seed {run.seed} · {run.params.scenario.days} d · {run.turbineName} (assumed)</span>
          </div>
        </Card>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <Stat label="LPSP" value={fmt(s.lpsp, 3)} /><Stat label="Essential outage" value={fmt(s.essentialOutageHours)} unit="h" /><Stat label="Wind share" value={fmt(s.windShare * 100, 0)} unit="%" />
          <Stat label="CF PV / wind" value={`${fmt(s.cfPv * 100, 0)} / ${fmt(s.cfWind * 100, 0)}`} unit="%" /><Stat label="Autonomy" value={fmt(s.autonomyDays, 2)} unit="d" /><Stat label="Round-trip eff." value={fmt(s.roundTripEff * 100, 0)} unit="%" />
        </div>
        <div className="grid lg:grid-cols-2 gap-4">
          <Card><Areas title="Power by source" unit="W" data={data} xFmt={xd} lines={[{ key: 'pPv', name: 'PV', color: COLORS.pv }, { key: 'pWind', name: 'Wind', color: COLORS.wind }]} /></Card>
          <Card><Areas title="Load served and unmet" unit="W" data={data} xFmt={xd} lines={[{ key: 'pServed', name: 'Served', color: COLORS.load }, { key: 'pShed', name: 'Shed', color: COLORS.shed }, { key: 'pUnserved', name: 'Unserved', color: '#dc2626' }]} /></Card>
          <Card><Lines title="State of charge: true vs ESP32 estimate" unit="%" domain={[0, 100]} data={data} xFmt={xd} lines={[{ key: 'soc', name: 'True', color: COLORS.soc }, { key: 'est', name: 'Estimated', color: COLORS.est, dash: '5 3' }]} /></Card>
          <Card><Lines title="Battery voltage and current" data={data} xFmt={xd} lines={[{ key: 'vBat', name: 'V (V)', color: COLORS.volt }, { key: 'iBat', name: 'I (A)', color: COLORS.wind }]} /></Card>
          <Card><Lines title="Curtailed PV and dumped wind" unit="W" data={data} xFmt={xd} lines={[{ key: 'pCurt', name: 'Curtailed', color: COLORS.curt }, { key: 'pDump', name: 'Dump RD', color: COLORS.dump }]} /></Card>
          <Card><Lines title="Management tier" data={data} xFmt={xd} lines={[{ key: 'tier', name: 'Tier', color: COLORS.shed, type: 'stepAfter' }]} domain={[0, 4]} /></Card>
          <Card><Bars title="Daily energy" unit="Wh" data={daily} xKey="day" lines={[{ key: 'PV', name: 'PV', color: COLORS.pv }, { key: 'Wind', name: 'Wind', color: COLORS.wind }, { key: 'Load', name: 'Load served', color: COLORS.load }, { key: 'Unserved', name: 'Unmet', color: '#dc2626' }]} /></Card>
          <Card><Bars title="Wind-speed histogram" unit="% of time" data={hist} xKey="bin" lines={[{ key: 'share', name: '% time', color: COLORS.wind }]} /></Card>
          <Card className="lg:col-span-2"><Scatter2 title="Operating points on the turbine curve (available power vs wind speed)" xName="Wind speed (m/s)" yName="Available power (W)" points={pts} /></Card>
        </div>
        <Card title="Indicators: simulated vs measured">
          <table className="t"><thead><tr><th>Indicator</th><th>Simulated</th><th>Measured (fill from tests)</th></tr></thead><tbody>
            {row('PV energy', (x) => `${fmt(x.ePv)} Wh`)}{row('Wind energy', (x) => `${fmt(x.eWind)} Wh`)}{row('Demand', (x) => `${fmt(x.eDemand)} Wh`)}{row('Unserved energy (shed + involuntary)', (x) => `${fmt(x.eUnserved)} Wh`)}
            {row('LPSP', (x) => fmt(x.lpsp, 4))}{row('Essential-load outage', (x) => `${fmt(x.essentialOutageHours)} h`)}{row('Curtailed / dumped', (x) => `${fmt(x.eCurt)} / ${fmt(x.eDump)} Wh`)}
            {row('Generation utilisation', (x) => `${fmt(x.utilisation * 100)} %`)}{row('Battery throughput / equivalent cycles', (x) => `${fmt(x.batteryThroughputAh)} Ah / ${fmt(x.equivalentCycles, 2)}`)}
            {row('Shed events / LVD events', (x) => `${x.shedEvents} / ${x.lvdEvents}`)}{row('Charge current above recommended', (x) => `${fmt(x.chargeExceedHours)} h`)}{row('Max SoC estimate error', (x) => `${fmt(x.maxSocEstError * 100)} points`)}
          </tbody></table>
        </Card>
      </>)}

      <Card title="Configuration comparison (A–E, plus an extra solar+battery reference)" right={<Btn kind="primary" onClick={doCmp} disabled={busy}>{busy ? 'Running…' : 'Compare configurations'}</Btn>}>
        <p className="muted text-sm mb-2">Same seed, weather and load for every configuration. “S” is not part of the test programme: it is the solar-only-with-battery baseline for the central research question (does adding wind help?).</p>
        {cmp && (<>
          <div className="overflow-x-auto"><table className="t"><thead><tr><th>Configuration</th><th>E_pv Wh</th><th>E_wind Wh</th><th>LPSP</th><th>Unserved Wh</th><th>Essential outage h</th><th>Utilisation</th><th>Shed ev.</th><th>LVD ev.</th><th>Cycles</th></tr></thead><tbody>
            {cmp.map(({ config, result }) => (<tr key={config.id}><td title={config.description}>{config.name}</td><td>{fmt(result.summary.ePv, 0)}</td><td>{fmt(result.summary.eWind, 0)}</td><td>{fmt(result.summary.lpsp, 3)}</td><td>{fmt(result.summary.eUnserved, 0)}</td><td>{fmt(result.summary.essentialOutageHours)}</td><td>{fmt(result.summary.utilisation * 100, 0)} %</td><td>{result.summary.shedEvents}</td><td>{result.summary.lvdEvents}</td><td>{fmt(result.summary.equivalentCycles, 2)}</td></tr>))}
          </tbody></table></div>
          <div className="mt-4"><Bars title="Unserved energy by configuration" unit="Wh" data={cmp.map(({ config, result }) => ({ x: config.id, Unserved: result.summary.eUnserved }))} lines={[{ key: 'Unserved', name: 'Unserved Wh', color: '#dc2626' }]} /></div>
        </>)}
        {!cmp && <Note>{CONFIGS.length} configurations will run with the current Scenario Builder settings (step ≥ 5 min).</Note>}
      </Card>
    </Page>
  );
}
