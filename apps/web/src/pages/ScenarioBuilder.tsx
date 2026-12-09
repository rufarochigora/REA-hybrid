import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ARCHETYPES, PRESETS, WT1_SPEC, parseHourlyCsv, runSimulation, type ArchetypeId, type Fault, type FaultType, type ScenarioSettings } from '@hybrid/sim-core';
import { Btn, Card, Note, Num, Page, Sim, Stat } from '../components/ui';
import { api, logEvent } from '../lib/api';
import { useApp } from '../lib/store';
import { fmt } from '../lib/util';

const FAULT_TYPES: FaultType[] = ['batteryDisconnected', 'cc1Failure', 'cc2Failure', 'overspeed', 'pvShading', 'sensorOffset', 'commsLoss', 'batteryOverTemp'];
const CLEARNESS: [string, number, number, number][] = [['Typical (mean kt 0.71)', 5.0, 4, 1.6], ['Clear season', 5.8, 6, 1.2], ['Low sun', 4.5, 4, 1.6], ['Cloudy', 3.2, 2, 3]];

export default function ScenarioBuilder() {
  const { design, scenario: s, setScenario, setLastRun } = useApp();
  const [name, setName] = useState('My scenario');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof runSimulation> | null>(null);
  const up = (p: Partial<ScenarioSettings>) => setScenario({ ...s, ...p });
  const params = { design, scenario: s };

  const run = () => {
    setBusy(true); setMsg('');
    setTimeout(() => {
      const r = runSimulation(params);
      setResult(r); setLastRun(r); setBusy(false);
      logEvent('scenario.run_local', { seed: s.seed, days: s.days });
    }, 20);
  };
  const save = async () => {
    try { await api('/scenarios', { method: 'POST', body: { name, description: '', params } }); setMsg('Saved to Saved Scenarios.'); }
    catch (e) { setMsg(`Could not save: ${(e as Error).message}`); }
  };
  const upload = async (f: File | undefined, kind: 'irradiance' | 'wind') => {
    if (!f) return;
    const vals = parseHourlyCsv(await f.text());
    up({ measured: { ...s.measured, [kind]: vals.length ? vals : undefined } });
    setMsg(`${vals.length} hourly ${kind} values loaded (replaces the synthetic series, cycled if shorter than the run).`);
  };
  const addFault = () => up({ faults: [...s.faults, { type: 'commsLoss', startHour: 10, endHour: 12 }] });
  const setFault = (i: number, f: Partial<Fault>) => up({ faults: s.faults.map((x, k) => (k === i ? { ...x, ...f } : x)) });
  const sm = result?.summary;

  return (
    <Page title="Scenario Builder" subtitle={<>Set the weather, load, configuration and faults, then run. The seed makes the result reproducible: the same seed and parameters always give identical output. Results are <Sim />.</>}>
      <Card title="Quick presets">
        <div className="flex flex-wrap gap-2">{PRESETS.map((p) => <Btn key={p.id} onClick={() => setScenario(p.apply(s))} title={p.description}>{p.name}</Btn>)}</div>
        <p className="muted text-xs mt-2">Presets change days, sun, wind, load profile and faults. Hover a button for details.</p>
      </Card>

      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Time and randomness">
          <div className="grid grid-cols-2 gap-3">
            <Num label="Days" value={s.days} min={1} max={30} onChange={(v) => up({ days: v })} />
            <label className="text-sm flex flex-col gap-0.5">Time step
              <select value={s.stepMin} onChange={(e) => up({ stepMin: Number(e.target.value) })}>{[1, 5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select>
            </label>
            <Num label="Seed" value={s.seed} min={0} step={1} onChange={(v) => up({ seed: v })} />
            <div className="flex items-end"><Btn onClick={() => up({ seed: Math.floor(Math.random() * 1e6) })}>Random seed</Btn></div>
            <Num label="Start day of year" value={s.startDayOfYear} min={1} max={365} onChange={(v) => up({ startDayOfYear: v })} />
            <Num label="Initial SoC" value={s.initialSoc} min={0} max={1} step={0.05} onChange={(v) => up({ initialSoc: v })} />
          </div>
        </Card>

        <Card title="Sun and wind">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm flex flex-col gap-0.5 col-span-2">Clearness preset <span className="text-[10px] uppercase bg-amber-100 text-amber-900 px-1 rounded w-fit">assumed</span>
              <select onChange={(e) => { const c = CLEARNESS[Number(e.target.value)]; up({ psh: c[1], clearnessA: c[2], clearnessB: c[3] }); }} defaultValue="0">{CLEARNESS.map((c, i) => <option key={c[0]} value={i}>{c[0]}</option>)}</select>
            </label>
            <Num label="Design PSH" value={s.psh} unit="h" min={0.5} max={9} step={0.1} assumed onChange={(v) => up({ psh: v })} />
            <Num label="Mean wind at hub" value={s.windMean} unit="m/s" min={0.3} max={15} step={0.1} assumed onChange={(v) => up({ windMean: v })} />
            <Num label="Weibull k" value={s.weibullK} min={1} max={4} step={0.1} assumed onChange={(v) => up({ weibullK: v })} />
            <Num label="Wind autocorrelation" value={s.windAutocorr} min={0} max={0.99} step={0.01} assumed onChange={(v) => up({ windAutocorr: v })} />
            <label className="text-sm flex flex-col col-span-2">Measured hourly irradiance CSV (W/m²)<input type="file" accept=".csv,.txt" onChange={(e) => upload(e.target.files?.[0], 'irradiance')} /></label>
            <label className="text-sm flex flex-col col-span-2">Measured hourly wind CSV (m/s)<input type="file" accept=".csv,.txt" onChange={(e) => upload(e.target.files?.[0], 'wind')} /></label>
            {(s.measured?.irradiance || s.measured?.wind) && <div className="col-span-2"><Btn onClick={() => up({ measured: undefined })}>Clear measured data (back to synthetic)</Btn></div>}
          </div>
        </Card>

        <Card title="System and load">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm flex flex-col gap-0.5 col-span-2">Load profile
              <select value={s.profile} onChange={(e) => up({ profile: e.target.value as ScenarioSettings['profile'] })}>
                <option value="baseline">Baseline 225 Wh/day (L1–L5)</option><option value="stress">Stress 345 Wh/day (adds L6)</option><option value="essential">Essential 128 Wh/day (L1–L3)</option><option value="custom">Custom (every load as defined in Design Parameters)</option>
              </select>
            </label>
            <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={s.pvEnabled} onChange={(e) => up({ pvEnabled: e.target.checked })} />PV1 + CC1</label>
            <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={s.windEnabled} onChange={(e) => up({ windEnabled: e.target.checked })} />WT1 + CC2</label>
            <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={s.batteryEnabled} onChange={(e) => up({ batteryEnabled: e.target.checked })} />Battery BT1</label>
            <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={s.managementEnabled} onChange={(e) => up({ managementEnabled: e.target.checked })} />Energy management</label>
            <label className="text-sm flex flex-col gap-0.5 col-span-2">Turbine
              <select value={s.turbine.archetype} onChange={(e) => up({ turbine: e.target.value === 'wt1' ? WT1_SPEC : { archetype: e.target.value as ArchetypeId, sizing: 'equalArea', matchSpeeds: false } })}>
                {(Object.keys(ARCHETYPES) as ArchetypeId[]).map((a) => <option key={a} value={a}>{ARCHETYPES[a].name}</option>)}
              </select>
            </label>
          </div>
        </Card>
      </div>

      <Card title="Faults" right={<Btn onClick={addFault}>Add fault</Btn>}>
        {s.faults.length === 0 && <p className="muted text-sm">No faults. Times are hours since the start of the run.</p>}
        <div className="space-y-2">
          {s.faults.map((f, i) => (
            <div key={i} className="flex flex-wrap gap-2 items-end">
              <label className="text-sm flex flex-col">Type<select value={f.type} onChange={(e) => setFault(i, { type: e.target.value as FaultType })}>{FAULT_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
              <Num label="From (h)" value={f.startHour} step={0.5} onChange={(v) => setFault(i, { startHour: v })} />
              <Num label="To (h)" value={f.endHour} step={0.5} onChange={(v) => setFault(i, { endHour: v })} />
              {(f.type === 'pvShading' || f.type === 'sensorOffset') && <Num label={f.type === 'pvShading' ? 'Loss fraction' : 'Offset (A)'} value={f.magnitude ?? (f.type === 'pvShading' ? 0.6 : 0.005)} step={0.005} onChange={(v) => setFault(i, { magnitude: v })} />}
              <Btn onClick={() => up({ faults: s.faults.filter((_, k) => k !== i) })}>Remove</Btn>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap gap-3 items-end">
          <Btn kind="primary" onClick={run} disabled={busy}>{busy ? 'Running…' : 'Run simulation'}</Btn>
          <label className="text-sm flex flex-col">Scenario name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <Btn onClick={save}>Save scenario</Btn>
          {result && <Link className="underline text-teal-700 dark:text-teal-400 text-sm" to="/analysis">Open full analysis →</Link>}
        </div>
        {msg && <p className="text-sm mt-2" role="status">{msg}</p>}
      </Card>

      {sm && (
        <>
          <Note>Energy balance check: generation {fmt(sm.eGen)} Wh = direct {fmt(sm.eDirect)} + to battery {fmt(sm.eChg)} + curtailed {fmt(sm.eCurt)} + dumped {fmt(sm.eDump)} (residual {sm.conservationGen.toExponential(1)} Wh).</Note>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <Stat label="PV energy" value={fmt(sm.ePv, 0)} unit="Wh" /><Stat label="Wind energy" value={fmt(sm.eWind, 0)} unit="Wh" note={`${fmt(sm.windShare * 100, 0)} % of generation`} />
            <Stat label="Demand" value={fmt(sm.eDemand, 0)} unit="Wh" /><Stat label="Unserved" value={fmt(sm.eUnserved, 0)} unit="Wh" note={`LPSP ${fmt(sm.lpsp, 3)}`} />
            <Stat label="Essential outage" value={fmt(sm.essentialOutageHours)} unit="h" /><Stat label="Utilisation" value={fmt(sm.utilisation * 100, 0)} unit="%" />
            <Stat label="Curtailed" value={fmt(sm.eCurt, 0)} unit="Wh" /><Stat label="Dumped (RD)" value={fmt(sm.eDump, 0)} unit="Wh" />
            <Stat label="Equivalent cycles" value={fmt(sm.equivalentCycles, 2)} /><Stat label="Shed / LVD events" value={`${sm.shedEvents} / ${sm.lvdEvents}`} />
            <Stat label="Min SoC" value={fmt(sm.minSoc * 100, 0)} unit="%" /><Stat label="Charge > rec." value={fmt(sm.chargeExceedHours)} unit="h" />
          </div>
        </>
      )}
    </Page>
  );
}
