import { useCallback, useEffect, useRef, useState } from 'react';
import { Simulation, type Fault, type SimParams, type StepRecord, type TurbineModel } from '@hybrid/sim-core';

/** Stepwise simulation with a history of records and snapshots (scrub back, edit, resume). */
export function useLiveSim(params: SimParams) {
  const simRef = useRef<Simulation | null>(null);
  const hist = useRef<{ rec: StepRecord; snap: ReturnType<Simulation['snapshot']> }[]>([]);
  const [, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(600);
  const [view, setView] = useState<number | null>(null); // null = follow latest
  const key = JSON.stringify(params);

  useEffect(() => {
    simRef.current = new Simulation({ ...params, scenario: { ...params.scenario, stepMin: 1 } });
    hist.current = [];
    setView(null);
    setPlaying(false);
    stepOnce(1);
  }, [key]);

  const stepOnce = useCallback((n: number) => {
    const sim = simRef.current;
    if (!sim) return;
    for (let i = 0; i < n && !sim.done; i++) {
      const snap = sim.snapshot();
      hist.current.push({ rec: sim.step(), snap });
    }
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), acc = 0;
    const loop = (now: number) => {
      acc += ((now - last) / 1000) * speed;
      last = now;
      const n = Math.min(Math.floor(acc / 60), 240);
      if (n > 0) { acc -= n * 60; if (view !== null) { setView(null); } stepOnce(n); }
      if (simRef.current?.done) { setPlaying(false); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, stepOnce, view]);

  const len = hist.current.length;
  const idx = view ?? len - 1;
  const entry = hist.current[Math.max(0, idx)];
  const atLatest = view === null || view >= len - 1;

  const toggle = (id: string) => {
    const sim = simRef.current;
    if (!sim) return;
    const c = sim.controls;
    if (id === 'S1') c.s1 = !c.s1; else if (id === 'S2') c.s2 = !c.s2; else if (id === 'S3') c.s3 = !c.s3; else if (id === 'S4') c.s4 = !c.s4; else if (id === 'SWB') c.swB = !c.swB;
    else { const cur = c.loadOverride[id] ?? 'auto'; c.loadOverride[id] = cur === 'auto' ? 'off' : cur === 'off' ? 'on' : 'auto'; }
    setTick((t) => t + 1);
  };
  const inject = (f: Fault) => { simRef.current?.params.scenario.faults.push(f); setTick((t) => t + 1); };
  const resumeFrom = () => {
    const sim = simRef.current;
    if (!sim || view === null) return;
    const e = hist.current[view];
    sim.restore(e.snap);
    hist.current = hist.current.slice(0, view);
    setView(null);
    stepOnce(1);
  };
  const reset = () => { const p = params; simRef.current = new Simulation({ ...p, scenario: { ...p.scenario, stepMin: 1 } }); hist.current = []; setView(null); setPlaying(false); stepOnce(1); };

  const sim = simRef.current;
  const rec = entry?.rec ?? null;
  const shown = rec && atLatest && sim ? { ...rec, isolators: { ...sim.controls } as StepRecord['isolators'] } : rec;
  return {
    rec: shown, records: hist.current.map((h) => h.rec), len, idx, playing, setPlaying, speed, setSpeed, setView, stepOnce, toggle, inject, resumeFrom, reset,
    atLatest, done: !!sim?.done, controls: sim?.controls, turbine: sim?.turbine as TurbineModel | undefined, faults: sim?.params.scenario.faults ?? [],
  };
}

/** Plain-language description of what the system is doing in a record. */
export function explain(r: StepRecord | null): string {
  if (!r) return '';
  const parts: string[] = [];
  if (r.k0 && r.pWind === 0) parts.push('The turbine is braked (K0 closed), so no wind power reaches the bus.');
  if (r.faultActive) parts.push(`${r.faultActive} fault(s) are active.`);
  parts.push(`Generation is ${['low', 'medium', 'high'][r.genClass]} relative to load (${r.pGen.toFixed(0)} W in, ${r.pDemand.toFixed(0)} W wanted).`);
  if (r.lvd) parts.push('LVD1 is OPEN: the hardware has disconnected the loads to protect the battery. Only the ESP32 stays powered.');
  else if (r.tier > 0) parts.push(`Energy management is at tier ${r.tier}: it has shed lower-priority loads because the estimated SoC (${(r.socEst * 100).toFixed(0)} %) is low.`);
  if (r.pBat > 0.5) parts.push(`The battery is charging at ${r.pBat.toFixed(0)} W.`);
  else if (r.pBat < -0.5) parts.push(`The battery is discharging at ${(-r.pBat).toFixed(0)} W to cover the shortfall.`);
  if (r.pDump > 0.5) parts.push(`Surplus wind is being dumped into RD (${r.pDump.toFixed(0)} W).`);
  if (r.pCurt > 0.5) parts.push(`${r.pCurt.toFixed(0)} W of PV is curtailed because the battery cannot accept more.`);
  if (r.pUnserved > 0.5) parts.push(`${r.pUnserved.toFixed(0)} W of demand cannot be served.`);
  return parts.join(' ');
}
