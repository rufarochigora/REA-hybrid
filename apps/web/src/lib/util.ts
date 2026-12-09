import type { Series } from '@hybrid/sim-core';

export const fmt = (v: number, dp = 1) => (Number.isFinite(v) ? v.toFixed(dp) : '–');

export function download(name: string, text: string, mime = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Mean-downsample a series set to at most `max` points for charts. */
export function downsample(series: Series, keys: string[], max = 600): Record<string, number>[] {
  const n = series[keys[0]]?.length ?? 0;
  const step = Math.max(1, Math.ceil(n / max));
  const out: Record<string, number>[] = [];
  for (let i = 0; i < n; i += step) {
    const row: Record<string, number> = { i };
    for (const k of keys) {
      let s = 0, c = 0;
      for (let j = i; j < Math.min(n, i + step); j++) { s += series[k][j]; c++; }
      row[k] = s / c;
    }
    out.push(row);
  }
  return out;
}

export const hoursLabel = (stepMin: number) => (i: number) => `${((i * stepMin) / 60 / 24).toFixed(1)} d`;
export const COLORS = { pv: '#d97706', wind: '#0369a1', load: '#15803d', soc: '#0f172a', est: '#dc2626', volt: '#7c3aed', dump: '#be123c', curt: '#64748b', shed: '#7c3aed' };
