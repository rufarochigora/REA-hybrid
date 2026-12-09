import { useEffect, useMemo, useState } from 'react';
import { DESIGN_FIELDS, defaultDesign, engineeringChecks, getPath, setPath, validateDesign, type DesignParams, type LoadDef } from '@hybrid/sim-core';
import { Assumed, Btn, Card, Note, Num, Page } from '../components/ui';
import { api, logEvent } from '../lib/api';
import { useApp } from '../lib/store';

interface Ver { id: string; version: number; note: string; createdAt: string; params: DesignParams }
const hoursToText = (h: [number, number][]) => h.map(([a, b]) => `${a}-${b}`).join(', ');
const textToHours = (t: string): [number, number][] => t.split(',').map((x) => x.trim().split('-').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite)) as [number, number][];

export default function DesignParameters() {
  const { design, designVersion, setDesign } = useApp();
  const [d, setD] = useState<DesignParams>(design);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [versions, setVersions] = useState<Ver[]>([]);
  useEffect(() => setD(design), [design]);
  const load = () => api<Ver[]>('/design-params?all=1').then(setVersions).catch(() => undefined);
  useEffect(() => { load(); }, []);

  const errors = useMemo(() => validateDesign(d), [d]);
  const checks = useMemo(() => engineeringChecks(d), [d]);
  const groups = useMemo(() => [...new Set(DESIGN_FIELDS.map((f) => f.group))], []);
  const setLoad = (i: number, p: Partial<LoadDef>) => setD({ ...d, loads: d.loads.map((l, k) => (k === i ? { ...l, ...p } : l)) });

  const save = async () => {
    if (errors.length) return;
    try { const r = await api<{ version: number }>('/design-params', { method: 'POST', body: { params: d, note } }); setDesign(d, r.version); setMsg(`Saved as version ${r.version}. Earlier versions are kept.`); setNote(''); load(); }
    catch (e) { setMsg(`Could not save: ${(e as Error).message}`); }
  };
  const reset = async () => {
    try { const r = await api<{ version: number }>('/design-params/reset', { method: 'POST' }); const fresh = defaultDesign(); setDesign(fresh, r.version); setMsg(`Reset to proposal defaults (version ${r.version}).`); load(); }
    catch (e) { setMsg((e as Error).message); }
  };

  return (
    <Page title="Design Parameters" subtitle="Every rating and threshold in one place. Edits are validated, recomputed live in the engineering checks, and saved as new versions (nothing is overwritten).">
      <div className="grid xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 space-y-4">
          {groups.map((g) => (
            <Card key={g} title={g}>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {DESIGN_FIELDS.filter((f) => f.group === g).map((f) => (
                  <Num key={f.path} label={f.label} unit={f.unit} min={f.min} max={f.max} step={f.step} assumed={f.assumed} value={getPath(d, f.path)} onChange={(v) => setD(setPath(d, f.path, v))} />
                ))}
              </div>
            </Card>
          ))}
          <Card title="Loads">
            <div className="overflow-x-auto"><table className="t"><thead><tr><th>ID</th><th>Name</th><th>Power W</th><th>Class</th><th>Hours (start-end)</th><th>Shed tier</th><th>Relay</th></tr></thead><tbody>
              {d.loads.map((l, i) => (<tr key={l.id}><td>{l.id}</td><td>{l.name}</td>
                <td><input type="number" style={{ width: 80 }} value={l.powerW} min={0} step={0.5} onChange={(e) => setLoad(i, { powerW: parseFloat(e.target.value) })} /></td>
                <td>{l.cls}</td><td><input style={{ width: 140 }} defaultValue={hoursToText(l.hours)} onBlur={(e) => setLoad(i, { hours: textToHours(e.target.value) })} /></td>
                <td>{l.shedTier || 'never'}</td><td>{l.relay ?? '–'}</td></tr>))}
            </tbody></table></div>
            <p className="muted text-xs mt-2">Profiles: baseline = L1–L5, stress = L1–L6, essential = L1–L3. Hours like “6-7, 18-19”.</p>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Engineering checks (live)">
            {errors.length > 0 && <Note tone="warn"><b>Fix before saving:</b><ul className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Note>}
            <table className="t mt-2"><tbody>
              {checks.map((c) => (<tr key={c.id}><td><div>{c.label}{c.id === 'rho' || c.id === 'eta' ? <Assumed /> : null}</div><div className="muted text-xs">{c.formula}</div>{c.note && <div className={`text-xs ${c.status === 'warn' ? 'text-amber-700 dark:text-amber-300' : 'muted'}`}>{c.note}</div>}</td>
                <td className="whitespace-nowrap"><b>{c.value.toFixed(c.value < 10 ? 2 : 1)}</b> {c.unit}</td><td>{c.status === 'ok' ? '✅' : c.status === 'warn' ? '⚠️' : ''}</td></tr>))}
            </tbody></table>
          </Card>
          <Card title="Save">
            <label className="text-sm flex flex-col gap-1">Change note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What and why" /></label>
            <div className="flex gap-2 mt-3 flex-wrap"><Btn kind="primary" onClick={save} disabled={errors.length > 0}>Save new version</Btn><Btn onClick={() => setD(design)}>Discard edits</Btn><Btn kind="danger" onClick={reset}>Reset to proposal defaults</Btn></div>
            {msg && <p className="text-sm mt-2" role="status">{msg}</p>}
            <p className="muted text-xs mt-2">Current version in use: {designVersion ?? 'built-in defaults'}</p>
          </Card>
          <Card title="Version history">
            <ul className="text-sm space-y-1.5 max-h-72 overflow-auto">{versions.map((v) => (<li key={v.id} className="flex justify-between gap-2"><span>v{v.version} · {new Date(v.createdAt).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })}<br /><span className="muted text-xs">{v.note || '(no note)'}</span></span><Btn onClick={() => { setD(v.params); setDesign(v.params, v.version); logEvent('parameters.edit_local', { loaded: v.version }); }}>Load</Btn></li>))}</ul>
          </Card>
        </div>
      </div>
    </Page>
  );
}
