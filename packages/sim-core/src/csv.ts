import { DISCLAIMER, type Series } from './types';

export function seriesToCsv(series: Series, meta?: { seed?: number; name?: string }): string {
  const keys = Object.keys(series);
  const n = keys.length ? series[keys[0]].length : 0;
  const lines: string[] = [`# ${DISCLAIMER}`];
  if (meta) lines.push(`# name=${meta.name ?? ''} seed=${meta.seed ?? ''} timezone=Africa/Harare units: W, Wh, V, A, degC, m/s, SoC fraction`);
  lines.push(keys.join(','));
  for (let i = 0; i < n; i++) lines.push(keys.map((k) => { const v = series[k][i]; return Number.isInteger(v) ? String(v) : v.toFixed(5); }).join(','));
  return lines.join('\n');
}

/** Parse a CSV of hourly numbers (single numeric column, or the column named in `column`). */
export function parseHourlyCsv(text: string, column?: string): number[] {
  const rows = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (!rows.length) return [];
  const head = rows[0].split(/[,;\t]/).map((x) => x.trim());
  const hasHeader = head.some((h) => Number.isNaN(parseFloat(h)));
  let idx = head.length - 1;
  if (hasHeader && column) { const i = head.findIndex((h) => h.toLowerCase() === column.toLowerCase()); if (i >= 0) idx = i; }
  const out: number[] = [];
  for (const r of hasHeader ? rows.slice(1) : rows) { const v = parseFloat(r.split(/[,;\t]/)[idx]); if (Number.isFinite(v)) out.push(v); }
  return out;
}
