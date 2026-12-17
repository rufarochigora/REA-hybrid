import { useEffect, useMemo, useRef, useState } from 'react';
import { detailed, type SimParams } from '@hybrid/sim-core';
import { Btn, Card, Page } from '../components/ui';
import ComponentLab from '../components/ComponentLab';
import CircuitTools from '../components/CircuitTools';
import { useApp } from '../lib/store';
import Live from './Live';

type R = Record<string, number>;
// id, x, y
const TILES: [string, number, number][] = [
  ['PV1', 10, 40], ['S1', 110, 40], ['F1', 210, 40], ['PVcable', 310, 40], ['CC1', 410, 40], ['F2', 510, 40], ['Sh1', 610, 40],
  ['WT1', 10, 160], ['K0', 210, 220], ['RD', 310, 220], ['F3', 510, 160], ['Sh2', 610, 160],
  ['BT1', 310, 340], ['F4', 410, 340], ['S3', 510, 340], ['Sh3', 610, 340], ['F6', 610, 440], ['DC1', 510, 440],
  ['LVD1', 750, 40], ['Sh4', 850, 40],
  ['F5', 970, 120], ['L1', 1150, 120], ['F7', 970, 180], ['K4', 1060, 180], ['L3', 1150, 180],
  ['F8', 970, 240], ['K1', 1060, 240], ['L4', 1150, 240], ['F9', 970, 300], ['K2', 1060, 300], ['L5', 1150, 300],
  ['K3', 1060, 360], ['L6', 1150, 360], ['F10', 970, 420], ['S4', 1060, 420], ['INV', 1150, 420],
];
// path, component carrying the current, reading key, colour
const WIRES: [string, string, string, string][] = [
  ['M90,60 H410', 'F1', 'i_A', '#d97706'], ['M490,60 H720', 'Sh1', 'i_A', '#d97706'],
  ['M90,170 H410', 'WT1', 'iPhRms_A', '#0369a1'], ['M90,180 H410', 'WT1', 'iPhRms_A', '#7c3aed'], ['M90,190 H410', 'WT1', 'iPhRms_A', '#be123c'],
  ['M490,180 H510', 'F3', 'i_A', '#0369a1'], ['M590,180 H720', 'Sh2', 'i_A', '#0369a1'], ['M390,360 H720', 'Sh3', 'i_A', '#7c3aed'], ['M720,460 H590', 'F6', 'i_A', '#15803d'],
  ['M720,60 H940', 'Sh4', 'i_A', '#15803d'],
  ['M940,140 H1150', 'F5', 'i_A', '#15803d'], ['M940,200 H1150', 'F7', 'i_A', '#15803d'], ['M940,260 H1150', 'F8', 'i_A', '#15803d'],
  ['M940,320 H1150', 'L5', 'i_A', '#15803d'], ['M1010,340 V380 H1150', 'L6', 'i_A', '#15803d'], ['M940,440 H1150', 'F10', 'i_A', '#15803d'],
];
const UNITS: [RegExp, string][] = [[/_V$|V$/, 'V'], [/_A$|I_A$/, 'A'], [/_W$/, 'W'], [/_C$/, '°C'], [/Pct$/, '%']];
const unit = (k: string) => UNITS.find(([re]) => re.test(k))?.[1] ?? '';
const short = (r: R, id: string) => {
  if (id === 'K0') return r.energised ? 'brake released' : 'BRAKE ON';
  if ('blown' in r) return `${r.i_A.toFixed(2)} A${r.blown ? ' BLOWN' : ''}`;
  if ('closed' in r) return r.closed ? `${r.i_A.toFixed(2)} A` : 'OPEN';
  if ('contactClosed' in r) return r.contactClosed ? 'contact closed' : 'contact open';
  if ('rpm' in r && 'tsr' in r) return `${r.rpm.toFixed(0)} rpm ${r.pRect_W.toFixed(0)} W`;
  if ('soc' in r) return `${r.v_V.toFixed(2)} V ${(r.socMean * 100).toFixed(0)} %`;
  if ('pout_W' in r) return `${r.vin_V.toFixed(1)} V → ${r.pout_W.toFixed(0)} W`;
  if ('dropTotal_V' in r || 'drop_mV' in r) return `${r.i_A.toFixed(2)} A`;
  if ('duty' in r) return `${r.p_W.toFixed(0)} W`;
  return `${r.v_V.toFixed(1)} V ${r.p_W.toFixed(1)} W`;
};
const SW = ['S1', 'S2', 'S3', 'S4', 'SW-B'];
const SPEEDS = [1, 10, 60, 600, 3600];

function DetailedView() {
  const { design, scenario } = useApp();
  const key = JSON.stringify({ design, scenario });
  const [nonce, setNonce] = useState(0);
  const run = useMemo(() => {
    const p = JSON.parse(key) as SimParams;
    const x = new detailed.DetailedRun(p, { dtMax_s: 10 });
    x.step();
    return x;
  }, [key, nonce]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const [sel, setSel] = useState('BT1');
  const [, setTick] = useState(0);
  const [sw, setSw] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState('');
  const hist = useRef<number[]>([]);

  useEffect(() => { const c = scenario.controls; setSw({ S1: c.s1, S2: c.s2, S3: c.s3, S4: c.s4, 'SW-B': c.swB }); setPlaying(false); setErr(''); }, [run]);
  useEffect(() => { hist.current = []; }, [sel, run]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), target = run.t_s, shown = 0;
    const loop = (now: number) => {
      target += (Math.min(now - last, 100) / 1000) * speed; last = now;
      const t0 = performance.now();
      try { while (!run.done && run.t_s < target && performance.now() - t0 < 12) run.step(); }
      catch (e) { setErr(String(e)); setPlaying(false); return; }
      if (now - shown > 100) { shown = now; setTick((t) => t + 1); }
      if (run.done) { setTick((t) => t + 1); setPlaying(false); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, run]);

  const frames = useRef<{ run: unknown; list: { t: number; all: Map<string, R>; vBus: number; sw: Record<string, boolean> }[] }>({ run: null, list: [] });
  const [back, setBack] = useState<number | null>(null);
  if (frames.current.run !== run) frames.current = { run, list: [] };
  const sol = run.lastSol!;
  const live = { t: run.t_s, all: new Map<string, R>(run.plant.c.comps.map((c) => [c.id, c.readings(sol) as R])), vBus: sol.v[run.plant.nodes.bus], sw };
  const list = frames.current.list;
  if (!list.length || run.t_s - list[list.length - 1].t >= 300) { list.push(live); if (list.length > 600) list.shift(); }
  const past = playing || back === null ? undefined : list[back];
  const shownFrame = past ?? live;
  const { all, vBus } = shownFrame;
  const picked = all.get(sel);
  if (picked && playing) { hist.current.push(Object.values(picked)[0]); if (hist.current.length > 200) hist.current.shift(); }
  const lo = Math.min(...hist.current), hi = Math.max(...hist.current);
  const span = Math.max(hi - lo, 0.02 * Math.abs(hi), 0.05);

  const toggle = (id: string) => {
    const v = !sw[id], p = run.plant;
    if (id === 'S2' && !v && (all.get('WT1')?.rpm ?? 0) > 20 && !confirm('Opening S2 while the turbine is spinning removes its load and it will overspeed. Brake with SW-B first. Open anyway?')) return;
    if (id === 'S1') { if (!p.pv) return; p.c.get<detailed.Switch>('S1').set(v); }
    else if (id === 'S3') p.s3.set(v);
    else if (id === 'S4') p.s4.set(v);
    else { if (!p.wt) return; if (id === 'S2') p.wt.gen.setS2(v); else p.wt.gen.setSwB(v); }
    setSw({ ...sw, [id]: v });
    if (!playing) { run.step(); setTick((t) => t + 1); }
  };
  const t = shownFrame.t;

  return (
    <Page title="Live System View (circuit level)" subtitle="Every value is solved by the circuit engine. Click a component to inspect it. Simulation only.">
      <Card className="no-print">
        <div className="flex flex-wrap gap-3 items-center">
          <Btn kind="primary" onClick={() => { setBack(null); setPlaying(!playing); }}>{playing ? 'Pause' : 'Play'}</Btn>
          <Btn onClick={() => { run.step(); setTick((n) => n + 1); }}>Step</Btn>
          <Btn onClick={() => { setBack(null); setNonce((n) => n + 1); }}>Reset</Btn>
          <select aria-label="Speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select>
          {SW.map((id) => <Btn key={id} onClick={() => { if (!past) toggle(id); }}>{id}: {shownFrame.sw[id] ? 'closed' : 'open'}</Btn>)}
          <span className="text-sm">Day {Math.floor(t / 86400) + 1}, {new Date(t * 1000).toISOString().slice(11, 19)}</span>
        </div>
        <label className="flex gap-2 items-center text-sm">Look back
          <input type="range" className="flex-1" min={0} max={list.length - 1} value={past ? back! : list.length - 1} onChange={(e) => { setPlaying(false); const n = Number(e.target.value); setBack(n >= list.length - 1 ? null : n); }} />
          {past ? 'recorded values (view only)' : 'now'}
        </label>
        {past && <p className="muted text-xs">Schematic and inspector values show the recorded moment. The trend line and the panels below the inspector show the present.</p>}
        {err && <p className="text-sm" role="alert">{err}</p>}
      </Card>
      <Card>
        <div className="overflow-x-auto">
          <svg className="sch w-full" style={{ minWidth: 900 }} viewBox="0 0 1240 510">
            {WIRES.map(([d, id, k, color]) => {
              const i = all.get(id)?.[k] ?? 0, a = Math.abs(i);
              return <g key={d}><path d={d} className="wire" />{a > 0.02 && <path d={d} className={`flow ${i < 0 ? 'rev' : ''}`} stroke={color} strokeWidth={Math.min(8, 1.5 + a)} style={{ animationDuration: `${Math.max(0.3, 2 / (0.3 + a))}s` }} />}</g>;
            })}
            <path d="M720,30 V470 M940,60 V440" stroke="#b91c1c" strokeWidth={6} />
            {TILES.filter(([id]) => ['PV1', 'CC1', 'WT1', 'BT1', 'DC1', 'L1', 'L3', 'L4', 'L5', 'L6', 'INV'].includes(id) && (id !== 'WT1')).map(([id, x, y]) => (all.has(id) || all.has(`${id}.c`)) && (
              <path key={id} d={`M${x + 66},${y + 40} v7 m-8,0 h16 m-12,3 h8`} fill="none" stroke="#475569" strokeWidth={1.5} />
            ))}
            {run.plant.wt && <path d="M476,200 v7 m-8,0 h16 m-12,3 h8" fill="none" stroke="#475569" strokeWidth={1.5} />}
            <text x={720} y={20} textAnchor="middle" fontSize={12} fontWeight={700}>BB1 {vBus.toFixed(2)} V</text>
            <text x={60} y={506} fontSize={10}>⏚ marks a negative terminal tied to BB2, the common return (0 V reference)</text>
            {run.plant.wt && [['S2', 130, shownFrame.sw.S2 ? 'closed' : 'OPEN'], ['SW-B', 250, shownFrame.sw['SW-B'] ? 'BRAKE ON' : 'open'], ['CC2', 410, run.plant.wt.fw.mode]].map(([id, x, text]) => (
              <g key={id}>
                <rect className="box" x={Number(x)} y={160} width={80} height={40} rx={5} />
                <text x={Number(x) + 40} y={175} textAnchor="middle" fontSize={11} fontWeight={700}>{id}</text>
                <text x={Number(x) + 40} y={191} textAnchor="middle" fontSize={9}>{text}</text>
              </g>
            ))}
            {TILES.map(([id, x, y]) => {
              const r = all.get(id) ?? all.get(`${id}.c`);
              if (!r) return null;
              const rid = all.has(id) ? id : `${id}.c`;
              return (
                <g key={id} className="clickable" role="button" tabIndex={0} onClick={() => setSel(rid)} onKeyDown={(e) => e.key === 'Enter' && setSel(rid)}>
                  <rect className={`box ${r.blown || (r.brownOut && r.v_V > 0.5) || r.overload ? 'fault' : sel === rid ? 'ok' : ''}`} x={x} y={y} width={80} height={40} rx={5} />
                  {('blown' in r || 'closed' in r) && <path d={'blown' in r ? `M${x + 3},${y + 10} h18 M${x + 6},${y + 6} h12 v8 h-12 z` : `M${x + 3},${y + 11} h5 ${r.closed ? 'h10' : 'l9,-7 m1,7'} h5`} fill="none" stroke="currentColor" />}
                  <text x={x + 46} y={y + 15} textAnchor="middle" fontSize={11} fontWeight={700}>{id}</text>
                  <text x={x + 40} y={y + 31} textAnchor="middle" fontSize={9}>{short(r, id)}</text>
                </g>
              );
            })}
          </svg>
        </div>
      </Card>
      <Card title={`Inspector: ${sel}`}>
        {hist.current.length > 1 && (
          <svg viewBox="0 0 200 40" className="w-full h-12" preserveAspectRatio="none" aria-label="Recent trend of the first reading">
            <polyline fill="none" stroke="currentColor" points={hist.current.map((v, i) => `${i},${38 - ((v - lo) / span) * 36}`).join(' ')} />
          </svg>
        )}
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-6 text-sm">
          {Object.entries(picked ?? {}).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="muted">{k}</dt><dd>{Number.isFinite(v) ? `${Number(v.toFixed(3))} ${unit(k)}` : 'never'}</dd></div>)}
        </dl>
      </Card>
      <CircuitTools key={`${nonce}|${key}`} run={run} refresh={() => { if (!playing) run.step(); setTick((n) => n + 1); }} />
    </Page>
  );
}

export default function LivePage() {
  const [circuit, setCircuit] = useState(true);
  const [lab, setLab] = useState(false);
  return (
    <>
      <div className="no-print mb-2"><Btn onClick={() => setCircuit(!circuit)}>{circuit ? 'Switch to fast view (faults, scrub-back)' : 'Switch to circuit-level view'}</Btn> <Btn onClick={() => setLab(!lab)}>{lab ? 'Back to Live' : 'Component Lab'}</Btn></div>
      {lab ? <ComponentLab /> : circuit ? <DetailedView /> : <Live />}
    </>
  );
}
