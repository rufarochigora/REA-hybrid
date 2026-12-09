import { useMemo, useState } from 'react';
import { ARCHETYPES, PRESETS, WT1_SPEC, type ArchetypeId, type FaultType } from '@hybrid/sim-core';
import { Lines } from '../components/Charts';
import Schematic from '../components/Schematic';
import { Btn, Card, Page, Sim, Stat } from '../components/ui';
import { explain, useLiveSim } from '../lib/live';
import { logEvent } from '../lib/api';
import { useApp } from '../lib/store';
import { fmt } from '../lib/util';

const FAULTS: [FaultType, string][] = [
  ['batteryDisconnected', 'Battery disconnected (S3 open / BMS trip)'], ['cc1Failure', 'CC1 failure'], ['cc2Failure', 'CC2 failure'],
  ['overspeed', 'Turbine overspeed (gust > trip limit)'], ['pvShading', 'PV shading (60 % loss)'], ['sensorOffset', 'Current-sensor offset (50 mA)'],
  ['commsLoss', 'ESP32 comms loss (K1–K3 open)'], ['batteryOverTemp', 'Battery over-temperature'],
];
const SPEEDS = [1, 10, 60, 600, 3600];

export default function Live() {
  const { design, scenario, setScenario } = useApp();
  const params = useMemo(() => ({ design, scenario }), [design, scenario]);
  const L = useLiveSim(params);
  const [fault, setFault] = useState<FaultType>('batteryDisconnected');
  const [dur, setDur] = useState(2);
  const r = L.rec;
  const win = L.records.slice(Math.max(0, L.idx - 1440), L.idx + 1);
  const chartData = useMemo(() => {
    const step = Math.max(1, Math.ceil(win.length / 300));
    return win.filter((_, i) => i % step === 0).map((x) => ({ x: x.t / 60, pv: x.pPv, wind: x.pWind, load: x.pServed, soc: x.socTrue * 100, est: x.socEst * 100, v: x.vBat }));
  }, [L.idx, Math.floor(L.len / 15)]);
  const hrs = (v: number) => `${(v / 24).toFixed(1)} d`;

  if (!L.turbine) return <div>Loading simulation…</div>;
  return (
    <Page title="Live System View" subtitle={<>Animated single-line diagram of the simulated 12.8 V DC hybrid system. Click isolators (S1–S4, SW-B) and loads to operate them. All values are <Sim />.</>}>
      <Card className="no-print">
        <div className="flex flex-wrap gap-3 items-end">
          <Btn kind="primary" onClick={() => L.setPlaying(!L.playing)}>{L.playing ? 'Pause' : 'Play'}</Btn>
          <Btn onClick={() => L.stepOnce(1)}>Step 1 min</Btn>
          <Btn onClick={L.reset}>Reset</Btn>
          <label className="text-sm flex flex-col">Speed
            <select value={L.speed} onChange={(e) => L.setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×{s === 60 ? ' (1 step/s)' : ''}</option>)}</select>
          </label>
          <label className="text-sm flex flex-col">Scenario preset
            <select defaultValue="" onChange={(e) => { const p = PRESETS.find((x) => x.id === e.target.value); if (p) setScenario(p.apply(scenario)); }}>
              <option value="" disabled>Choose…</option>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="text-sm flex flex-col">Turbine
            <select value={scenario.turbine.archetype} onChange={(e) => setScenario({ ...scenario, turbine: e.target.value === 'wt1' ? WT1_SPEC : { archetype: e.target.value as ArchetypeId, sizing: 'equalArea', matchSpeeds: false } })}>
              {(Object.keys(ARCHETYPES) as ArchetypeId[]).map((a) => <option key={a} value={a}>{ARCHETYPES[a].name}</option>)}
            </select>
          </label>
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={scenario.managementEnabled} onChange={(e) => setScenario({ ...scenario, managementEnabled: e.target.checked })} />Energy management ON</label>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <span className="text-sm muted w-24">Timeline</span>
          <input type="range" className="flex-1" min={0} max={Math.max(0, L.len - 1)} value={L.idx} onChange={(e) => { L.setPlaying(false); L.setView(Number(e.target.value)); }} aria-label="Timeline scrubber" />
          <span className="text-sm w-40 text-right">step {L.idx + 1} / {L.len}{L.done ? ' (end)' : ''}</span>
          {!L.atLatest && <Btn onClick={L.resumeFrom} title="Restore the system to this moment and continue from here">Resume from here</Btn>}
        </div>
      </Card>

      <Card><Schematic rec={r} design={design} turbine={L.turbine} onToggle={L.toggle} label="LIVE (simulated)" /></Card>

      <Card title="What is happening now">
        <p className="text-sm" aria-live="polite">{explain(r)}</p>
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <Stat label="PV" value={fmt(r?.pPv ?? 0)} unit="W" /><Stat label="Wind (delivered)" value={fmt(r?.pWind ?? 0)} unit="W" />
        <Stat label="Load served" value={fmt(r?.pServed ?? 0)} unit="W" /><Stat label="SoC true / est" value={`${fmt((r?.socTrue ?? 0) * 100, 0)} / ${fmt((r?.socEst ?? 0) * 100, 0)}`} unit="%" />
        <Stat label="Battery V / I" value={`${fmt(r?.vBat ?? 0, 2)} / ${fmt(r?.iBat ?? 0)}`} unit="V / A" /><Stat label="Mgmt tier" value={String(r?.tier ?? 0)} note={r?.mgmtAction === 3 ? 'change held by 5-min dwell' : undefined} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card><Lines title="Power, last 24 h" unit="W" data={chartData} xFmt={hrs} lines={[{ key: 'pv', name: 'PV', color: '#d97706' }, { key: 'wind', name: 'Wind', color: '#0369a1' }, { key: 'load', name: 'Load served', color: '#15803d' }]} /></Card>
        <Card><Lines title="State of charge" unit="%" domain={[0, 100]} data={chartData} xFmt={hrs} lines={[{ key: 'soc', name: 'True SoC', color: '#0f172a' }, { key: 'est', name: 'ESP32 estimate', color: '#dc2626', dash: '5 3' }]} /></Card>
      </div>

      <Card title="Inject a fault" right={<span className="muted text-xs">Takes effect from the current simulated time</span>}>
        <div className="flex flex-wrap gap-3 items-end no-print">
          <label className="text-sm flex flex-col">Fault<select value={fault} onChange={(e) => setFault(e.target.value as FaultType)}>{FAULTS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          <label className="text-sm flex flex-col">Duration (h)<input type="number" min={0.25} step={0.25} value={dur} onChange={(e) => setDur(parseFloat(e.target.value))} style={{ width: 90 }} /></label>
          <Btn kind="danger" onClick={() => { const now = (r?.t ?? 0) / 60; L.inject({ type: fault, startHour: now, endHour: now + dur, magnitude: fault === 'sensorOffset' ? 0.05 : fault === 'pvShading' ? 0.6 : undefined }); logEvent('fault.inject', { type: fault, hours: dur }); }}>Inject</Btn>
        </div>
        <ul className="mt-3 text-sm list-disc pl-5">{L.faults.length === 0 ? <li className="muted">No faults injected.</li> : L.faults.map((f, i) => <li key={i}>{f.type}: {f.startHour.toFixed(1)}–{f.endHour.toFixed(1)} h</li>)}</ul>
      </Card>
    </Page>
  );
}
