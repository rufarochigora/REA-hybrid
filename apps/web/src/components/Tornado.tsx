import type { detailed } from '@hybrid/sim-core';

/** Horizontal tornado chart: each parameter is a bar from its low-case to its high-case metric value, around the base-case line. */
export function Tornado({ rows, base, metric, unit = '', digits = 3, top = 12 }: { rows: detailed.TornadoRow[]; base: number; metric: string; unit?: string; digits?: number; top?: number }) {
  const data = rows.map((r) => ({ r, lo: r.low[metric], hi: r.high[metric], swing: Math.abs(r.high[metric] - r.low[metric]) })).sort((a, b) => b.swing - a.swing).slice(0, top);
  const vals = data.flatMap((d) => [d.lo, d.hi]).concat(base);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (max - min < 1e-12) { min -= 1; max += 1; }
  const pad = (max - min) * 0.08; min -= pad; max += pad;
  const W = 760, L = 190, R = 70, rowH = 26, H = data.length * rowH + 44, x = (v: number) => L + ((v - min) / (max - min)) * (W - L - R);
  const f = (v: number) => `${v.toFixed(digits)}${unit}`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => min + t * (max - min));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Tornado chart of ${metric}`} style={{ width: '100%', height: 'auto' }}>
      {ticks.map((t) => (<g key={t}><line x1={x(t)} x2={x(t)} y1={20} y2={H - 22} stroke="var(--line)" strokeWidth={1} /><text x={x(t)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--muted)">{f(t)}</text></g>))}
      {data.map((d, i) => {
        const y = 26 + i * rowH, lo = Math.min(d.lo, d.hi), hi = Math.max(d.lo, d.hi);
        const lowIsLeft = d.lo <= d.hi;
        return (
          <g key={d.r.path}>
            <text x={L - 8} y={y + 4} textAnchor="end" fontSize={12} fill="var(--ink)">{d.r.label}</text>
            <rect x={x(lo)} y={y - 8} width={Math.max(2, x(base) - x(lo))} height={16} fill={lowIsLeft ? '#0369a1' : '#d97706'} opacity={lo < base ? 1 : 0}><title>{`${d.r.label}: ${lowIsLeft ? 'low' : 'high'} case ${f(lo)}`}</title></rect>
            <rect x={x(base)} y={y - 8} width={Math.max(2, x(hi) - x(base))} height={16} fill={lowIsLeft ? '#d97706' : '#0369a1'} opacity={hi > base ? 1 : 0}><title>{`${d.r.label}: ${lowIsLeft ? 'high' : 'low'} case ${f(hi)}`}</title></rect>
            {d.swing === 0 && <text x={x(base) + 6} y={y + 4} fontSize={11} fill="var(--muted)">no effect</text>}
            <text x={W - R + 6} y={y + 4} fontSize={11} fill="var(--muted)">{`±${f(d.swing / 2)}`}</text>
          </g>
        );
      })}
      <line x1={x(base)} x2={x(base)} y1={14} y2={H - 22} stroke="var(--ink)" strokeWidth={1.5} />
      <text x={x(base)} y={11} textAnchor="middle" fontSize={11} fill="var(--ink)">base {f(base)}</text>
    </svg>
  );
}
