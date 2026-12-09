import { useEffect, useRef } from 'react';
import type { ArchetypeId } from '@hybrid/sim-core';

export function useSpin(degPerSec: number) {
  const ref = useRef<SVGGElement>(null);
  const speed = useRef(degPerSec);
  speed.current = degPerSec;
  useEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, last = performance.now(), a = 0;
    const tick = (now: number) => {
      a = (a + (speed.current * (reduced ? 0.1 : 1) * (now - last)) / 1000) % 360;
      last = now;
      ref.current?.setAttribute('transform', `rotate(${a.toFixed(1)})`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return ref;
}

export const PX_PER_M = 95;
/** Display rotation speed from the model rotor rpm (0 when braked). */
export const spinFromRpm = (rpm: number) => Math.min(500, rpm * 0.35);

/**
 * Rotor drawn to scale (PX_PER_M). HAWTs are drawn face-on; VAWTs from above (top view),
 * so their rotation is visible. `diameterM` is the rotor diameter.
 */
export function Rotor({ archetype, diameterM, rpm, braked, heightM }: { archetype: ArchetypeId | 'custom'; diameterM: number; rpm: number; braked: boolean; heightM?: number }) {
  const R = Math.max(10, (diameterM / 2) * PX_PER_M);
  const ref = useSpin(braked ? 0 : spinFromRpm(rpm));
  const stroke = braked ? '#dc2626' : 'var(--ink)';
  const blades = (n: number, len: number, w: number) =>
    Array.from({ length: n }, (_, i) => <ellipse key={i} cx={0} cy={-len / 2} rx={w} ry={len / 2} fill="#94a3b8" stroke={stroke} strokeWidth={1.2} transform={`rotate(${(360 / n) * i})`} />);
  let body: JSX.Element;
  if (archetype === 'savonius') {
    body = (<>
      <path d={`M0,0 m${-R},0 a${R / 2},${R / 2} 0 0 1 ${R},0`} fill="none" stroke={stroke} strokeWidth={5} />
      <path d={`M0,0 m${R},0 a${R / 2},${R / 2} 0 0 1 ${-R},0`} fill="none" stroke={stroke} strokeWidth={5} transform="scale(1,-1)" />
    </>);
  } else if (archetype === 'darrieus') {
    body = (<>{[0, 120, 240].map((a) => <g key={a} transform={`rotate(${a})`}><rect x={-3} y={-R} width={6} height={R * 0.35} fill="#94a3b8" stroke={stroke} /><line x1={0} y1={0} x2={0} y2={-R * 0.8} stroke={stroke} strokeWidth={1} /></g>)}<circle r={R} fill="none" stroke={stroke} strokeDasharray="3 4" strokeWidth={0.8} /></>);
  } else if (archetype === 'helical') {
    body = (<>{[0, 120, 240].map((a) => <path key={a} d={`M0,0 Q${R * 0.7},${-R * 0.2} ${R * 0.2},${-R}`} fill="none" stroke="#64748b" strokeWidth={5} transform={`rotate(${a})`} />)}<circle r={R} fill="none" stroke={stroke} strokeDasharray="3 4" strokeWidth={0.8} /></>);
  } else if (archetype === 'hawt2') body = <>{blades(2, R, 4)}</>;
  else if (archetype === 'multiblade') body = <>{blades(5, R, 5)}</>;
  else body = <>{blades(3, R, 4.5)}</>;
  return (
    <g>
      <g ref={ref}>{body}</g>
      <circle r={5} fill="var(--card)" stroke={stroke} strokeWidth={1.5} />
      {archetype !== 'savonius' && archetype !== 'darrieus' && archetype !== 'helical' ? null : <text y={R + 12} textAnchor="middle" fontSize={9}>top view{heightM ? ` · H ${heightM.toFixed(2)} m` : ''}</text>}
    </g>
  );
}
