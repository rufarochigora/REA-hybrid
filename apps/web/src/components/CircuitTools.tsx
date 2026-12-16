import { useRef, useState } from 'react';
import { detailed } from '@hybrid/sim-core';
import { Plot } from './ComponentLab';
import { Btn, Card } from './ui';

type Spec = detailed.FaultSpec;
const FAULTS: [string, Spec][] = [
  ['Short circuit at BB1', { kind: 'short', node: 'BB1' }],
  ['Positive rail to frame (2 Ω)', { kind: 'groundFault' }],
  ['Battery isolator opens', { kind: 'batteryOpen' }],
  ['PV shading, one substring 80 %', { kind: 'pvShade', fraction: 0.8 }],
  ['PV soiling, 30 % loss', { kind: 'soiling', factor: 0.7 }],
  ['CC1 dead', { kind: 'cc1StuckOff' }],
  ['CC1 MPPT lost', { kind: 'cc1MpptLost' }],
  ['Sh3 sensor offset +3 A', { kind: 'inaOffset', channel: 3, amps: 3 }],
  ['ESP32 lock-up', { kind: 'espHang' }],
  ['ESP32 comms loss', { kind: 'commsLoss' }],
];
const LOADS = ['L1', 'L3', 'L4', 'L5', 'L6'];

/** Mount with a key that changes on reset, so fault undo handles never outlive their plant. */
export default function CircuitTools({ run, refresh }: { run: detailed.DetailedRun; refresh: () => void }) {
  const [active, setActive] = useState<Record<string, () => void>>({});
  const [a, setA] = useState('bus');
  const [b, setB] = useState('lb');
  const [err, setErr] = useState('');
  const p = run.plant, sol = run.lastSol!;
  const nodes = Object.entries(p.nodes).filter((e): e is [string, number] => typeof e[1] === 'number');
  const volt = (n: string) => sol.v[nodes.find(([k]) => k === n)?.[1] ?? 0] ?? 0;
  const trend = useRef<[number, number][]>([]);
  if (trend.current.at(-1)?.[0] !== run.t_s / 3600) trend.current = [...trend.current.slice(-600), [run.t_s / 3600, p.pack.cellVoltages_V(sol).reduce((x, y) => x + y, 0)]];
  const wt = p.wt?.gen.readings(sol);
  // reconstructed from the averaged solution: sinusoidal EMF, ideal 120-degree rectifier current blocks
  const wave = (f: (angle: number) => number) => Array.from({ length: 241 }, (_, k): [number, number] => [wt && wt.fE_Hz > 0 ? (k / 120 / wt.fE_Hz) * 1000 : k, f((k / 120) * 2 * Math.PI)]);
  const colours = ['#0369a1', '#7c3aed', '#be123c'];
  const emf = colours.map((color, n) => ({ color, pts: wave((x) => Math.SQRT2 * (wt?.ePhRms_V ?? 0) * Math.sin(x - (n * 2 * Math.PI) / 3)) }));
  const amps = [{ color: colours[0], pts: wave((x) => { const s = Math.sin(x); return Math.abs(s) > 0.5 ? Math.sign(s) * (wt?.iPhRms_A ?? 0) * Math.sqrt(1.5) : 0; }) }];
  const over = run.params.scenario.controls.loadOverride;

  const fault = (name: string, spec: Spec) => {
    try {
      const next = { ...active };
      if (next[name]) { next[name](); delete next[name]; } else next[name] = detailed.injectFault(p, spec);
      setActive(next); setErr(''); refresh();
    } catch (e) { setErr(String(e)); }
  };

  let curve: { v: number; i: number; w: number }[] = [];
  if (p.pv) {
    const arr = p.pv.arr, r = arr.readings(sol), gs = arr['gs']().map((g: number) => g * arr.soiling);
    curve = Array.from({ length: 61 }, (_, k) => {
      const v = (r.voc_V * k) / 60, i = Math.max(0, detailed.pvArrayCurrent(arr.p, v, gs, r.tc_C + 273.15).i);
      return { v, i, w: v * i };
    });
  }
  const pv = p.pv?.arr.readings(sol);
  const vMax = Math.max(pv?.voc_V ?? 0, 1), iMax = Math.max(...curve.map((c) => c.i), 0.1), wMax = Math.max(...curve.map((c) => c.w), 0.1);
  const line = (f: (c: (typeof curve)[number]) => number, m: number) => curve.map((c) => `${(c.v / vMax) * 300},${100 - (f(c) / m) * 95}`).join(' ');

  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title="Fault injection">
        <div className="flex flex-wrap gap-2">
          {FAULTS.map(([name, spec]) => <Btn key={name} kind={active[name] ? 'danger' : undefined} onClick={() => fault(name, spec)}>{active[name] ? 'Clear: ' : ''}{name}</Btn>)}
        </div>
        {err && <p role="alert" className="text-sm">{err}</p>}
        <p className="muted text-xs">Takes effect on the next step. A blown fuse or tripped BMS stays tripped; use Reset.</p>
      </Card>
      <Card title="Load overrides">
        <div className="flex flex-wrap gap-2">
          {LOADS.map((id) => (
            <label key={id} className="text-sm">{id}{' '}
              <select value={over[id] ?? 'auto'} onChange={(e) => { over[id] = e.target.value as 'auto' | 'on' | 'off'; refresh(); }}>
                <option>auto</option><option>on</option><option>off</option>
              </select>
            </label>
          ))}
        </div>
        <h3 className="text-sm font-semibold mt-4">Voltage probe</h3>
        <div className="flex gap-2 items-center text-sm">
          {([[a, setA], [b, setB]] as const).map(([v, set], n) => (
            <select key={n} aria-label={`Probe ${n + 1}`} value={v} onChange={(e) => set(e.target.value)}>{nodes.map(([k]) => <option key={k}>{k}</option>)}</select>
          ))}
          <strong>{(volt(a) - volt(b)).toFixed(3)} V</strong>
        </div>
      </Card>
      {pv && pv.voc_V < 1 && <Card title="PV1 I–V and P–V"><p className="text-sm muted">No sunlight, so there is no curve to draw. Run to daytime.</p></Card>}
      {pv && pv.voc_V >= 1 && (
        <Card title="PV1 I–V and P–V">
          <svg viewBox="0 0 300 100" className="w-full" aria-label="PV current and power against voltage">
            <polyline fill="none" stroke="#d97706" points={line((c) => c.i, iMax)} />
            <polyline fill="none" stroke="#15803d" points={line((c) => c.w, wMax)} />
            <circle cx={(pv.v_V / vMax) * 300} cy={100 - (pv.i_A / iMax) * 95} r={3} fill="#dc2626" />
          </svg>
          <p className="text-sm">Orange: current (max {iMax.toFixed(2)} A). Green: power (max {wMax.toFixed(1)} W). Red dot: operating point {pv.v_V.toFixed(1)} V, {pv.i_A.toFixed(2)} A.</p>
        </Card>
      )}
      <Card title="BT1 terminal voltage">
        <Plot minSpan={0.5} label="Sum of cell voltages (V) against time (h)" series={[{ color: '#7c3aed', pts: trend.current }]} />
      </Card>
      {wt && (
        <Card title="WT1 waveforms (reconstructed, idealised)">
          <Plot label="Three phase EMFs (V) against time (ms)" series={emf} />
          <Plot label="Phase A current (A) against time (ms)" series={amps} />
        </Card>
      )}
      <Card title="Event log">
        <ul className="text-sm max-h-48 overflow-y-auto">
          {p.c.eventLog.length === 0 && <li className="muted">No events yet.</li>}
          {p.c.eventLog.slice(-50).reverse().map((e, n) => (
            <li key={n}>{new Date(e.t_s * 1000).toISOString().slice(11, 19)} (day {Math.floor(e.t_s / 86400) + 1}) {e.component}: {e.kind} {e.detail ?? ''}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
