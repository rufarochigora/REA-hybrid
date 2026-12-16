import { useState } from 'react';
import { detailed } from '@hybrid/sim-core';
import { Card } from './ui';

export function Plot({ series, label, minSpan = 0 }: { minSpan?: number; series: { pts: [number, number][]; color: string }[]; label: string }) {
  const all = series.flatMap((s) => s.pts);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = Math.max(0, minSpan - (hi - lo)) / 2, y0 = lo - pad, y1 = hi + pad;
  return (
    <figure>
      <svg viewBox="0 0 300 100" className="w-full" aria-label={label}>
        {series.map((s, n) => <polyline key={n} fill="none" stroke={s.color} points={s.pts.map(([x, y]) => `${((x - x0) / (x1 - x0 || 1)) * 300},${98 - ((y - y0) / (y1 - y0 || 1)) * 96}`).join(' ')} />)}
      </svg>
      <figcaption className="muted text-xs">{label}. x: {x0.toPrecision(3)} to {x1.toPrecision(3)}; y: {y0.toPrecision(3)} to {y1.toPrecision(3)}</figcaption>
    </figure>
  );
}

const Slide = ({ name, v, set, min, max }: { name: string; v: number; set: (n: number) => void; min: number; max: number }) => (
  <label className="text-sm flex gap-2 items-center">{name}<input type="range" min={min} max={max} value={v} onChange={(e) => set(Number(e.target.value))} />{v}</label>
);
const range = (n: number) => Array.from({ length: n }, (_, k) => k / (n - 1));

export default function ComponentLab() {
  const [g, setG] = useState(1000), [tc, setTc] = useState(25), [shade, setShade] = useState(0);
  const [rating, setRating] = useState(10), [load, setLoad] = useState(10);
  const pv = detailed.extractPvParams(detailed.defaultPvDatasheet());
  const voc = detailed.pvVocAt(pv, g, tc + 273.15);
  const curve = range(80).map((f) => {
    const v = f * voc, i = Math.max(0, detailed.pvArrayCurrent(pv, v, [g, g * (1 - shade / 100)], tc + 273.15).i);
    return { v, i, p: v * i };
  });
  const fuse = new detailed.Fuse('lab', 1, 0, rating);
  const fusePts = range(60).map((f): [number, number] => { const m = 1.5 + f * 8.5; return [m, Math.log10(fuse.timeToBlow_s(m * rating))]; }).filter((p) => Number.isFinite(p[1]));
  const step = range(100).map((f): [number, number] => {
    const t = f * 1200;
    return [t, 4 * detailed.LFP_OCV.value(0.6) - load * (0.025 + 0.012 * (1 - Math.exp(-t / 20)) + 0.02 * (1 - Math.exp(-t / 300)))];
  });
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title="PV module (single diode, two substrings)">
        <Slide name="G W/m²" v={g} set={setG} min={100} max={1200} />
        <Slide name="Cell °C" v={tc} set={setTc} min={-5} max={75} />
        <Slide name="Shade %" v={shade} set={setShade} min={0} max={100} />
        <Plot label="Current (A) against voltage (V)" series={[{ color: '#d97706', pts: curve.map((c) => [c.v, c.i]) }]} />
        <Plot label="Power (W) against voltage (V)" series={[{ color: '#15803d', pts: curve.map((c) => [c.v, c.p]) }]} />
      </Card>
      <Card title="Fuse time–current (assumed model)">
        <Slide name="Rating A" v={rating} set={setRating} min={1} max={30} />
        <Plot label="log10 of time to blow (s) against multiple of rating" series={[{ color: '#dc2626', pts: fusePts }]} />
      </Card>
      <Card title="LiFePO₄ 4S discharge step (nominal pack, 60 % SoC)">
        <Slide name="Load A" v={load} set={setLoad} min={1} max={30} />
        <Plot label="Terminal voltage (V) against time (s); SoC drift ignored" series={[{ color: '#7c3aed', pts: step }]} />
      </Card>
    </div>
  );
}
