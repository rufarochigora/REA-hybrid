import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';

export interface Ln { key: string; name: string; color: string; dash?: string; type?: 'monotone' | 'stepAfter' }
const axis = { stroke: 'var(--muted)', fontSize: 11 };
const tip = { contentStyle: { background: 'var(--card)', border: '1px solid var(--line)', fontSize: 12 } };

export function Lines({ data, xKey = 'x', lines, unit, height = 220, domain, xFmt, title }: { data: object[]; xKey?: string; lines: Ln[]; unit?: string; height?: number; domain?: [number | string, number | string]; xFmt?: (v: number) => string; title?: string }) {
  return (
    <figure aria-label={title}>
      {title && <figcaption className="text-sm font-medium mb-1">{title}{unit ? <span className="muted"> ({unit})</span> : null}</figcaption>}
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
          <XAxis dataKey={xKey} tickFormatter={xFmt} {...axis} />
          <YAxis {...axis} domain={domain} width={44} />
          <Tooltip {...tip} labelFormatter={xFmt as never} formatter={(v: number) => (typeof v === 'number' ? v.toFixed(2) : v)} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {lines.map((l) => <Line key={l.key} type={l.type ?? 'monotone'} dataKey={l.key} name={l.name} stroke={l.color} strokeDasharray={l.dash} dot={false} strokeWidth={1.8} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}

export function Areas({ data, xKey = 'x', lines, unit, height = 220, xFmt, title }: { data: object[]; xKey?: string; lines: Ln[]; unit?: string; height?: number; xFmt?: (v: number) => string; title?: string }) {
  return (
    <figure aria-label={title}>
      {title && <figcaption className="text-sm font-medium mb-1">{title}{unit ? <span className="muted"> ({unit})</span> : null}</figcaption>}
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={data} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
          <XAxis dataKey={xKey} tickFormatter={xFmt} {...axis} />
          <YAxis {...axis} width={44} />
          <Tooltip {...tip} labelFormatter={xFmt as never} formatter={(v: number) => (typeof v === 'number' ? v.toFixed(2) : v)} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {lines.map((l) => <Area key={l.key} type="monotone" stackId="a" dataKey={l.key} name={l.name} stroke={l.color} fill={l.color} fillOpacity={0.55} isAnimationActive={false} />)}
        </AreaChart>
      </ResponsiveContainer>
    </figure>
  );
}

export function Bars({ data, xKey = 'x', lines, unit, height = 240, title }: { data: object[]; xKey?: string; lines: Ln[]; unit?: string; height?: number; title?: string }) {
  return (
    <figure aria-label={title}>
      {title && <figcaption className="text-sm font-medium mb-1">{title}{unit ? <span className="muted"> ({unit})</span> : null}</figcaption>}
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
          <XAxis dataKey={xKey} {...axis} />
          <YAxis {...axis} width={48} />
          <Tooltip {...tip} formatter={(v: number) => (typeof v === 'number' ? v.toFixed(1) : v)} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {lines.map((l) => <Bar key={l.key} dataKey={l.key} name={l.name} fill={l.color} isAnimationActive={false} />)}
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}

export function Scatter2({ points, xName, yName, curve, height = 260, title }: { points: { x: number; y: number }[]; xName: string; yName: string; curve?: { x: number; y: number }[]; height?: number; title?: string }) {
  return (
    <figure aria-label={title}>
      {title && <figcaption className="text-sm font-medium mb-1">{title}</figcaption>}
      <ResponsiveContainer width="100%" height={height}>
        <ScatterChart margin={{ left: 0, right: 8, top: 4, bottom: 12 }}>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
          <XAxis type="number" dataKey="x" name={xName} label={{ value: xName, position: 'insideBottom', offset: -6, fill: 'var(--muted)', fontSize: 11 }} {...axis} />
          <YAxis type="number" dataKey="y" name={yName} width={48} {...axis} />
          <Tooltip {...tip} cursor={{ strokeDasharray: '3 3' }} />
          <Scatter data={points} fill="#0369a1" fillOpacity={0.5} isAnimationActive={false} />
          {curve && <Scatter data={curve} line={{ stroke: '#dc2626', strokeWidth: 2 }} fill="#dc2626" shape={() => <g />} isAnimationActive={false} />}
        </ScatterChart>
      </ResponsiveContainer>
    </figure>
  );
}
