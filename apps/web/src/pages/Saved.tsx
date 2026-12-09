import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { SimParams, Summary } from '@hybrid/sim-core';
import { Btn, Card, Page, Sim } from '../components/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { fmt } from '../lib/util';

interface Sc { id: string; name: string; description: string; params: SimParams; seed: number; isReference: boolean; owner?: string; createdAt: string }
interface RunOut { runId: string; summary: Summary }

export default function Saved() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { setScenario, setDesign } = useApp();
  const list = useQuery({ queryKey: ['scenarios'], queryFn: () => api<Sc[]>('/scenarios') });
  const [runs, setRuns] = useState<Record<string, RunOut>>({});
  const [msg, setMsg] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['scenarios'] });
  const act = useMutation({
    mutationFn: async (a: { kind: string; s: Sc }) => {
      const { kind, s } = a;
      if (kind === 'run') { const r = await api<RunOut>(`/scenarios/${s.id}/run`, { method: 'POST' }); setRuns((x) => ({ ...x, [s.id]: r })); }
      else if (kind === 'dup') await api(`/scenarios/${s.id}/duplicate`, { method: 'POST' });
      else if (kind === 'ref') await api(`/scenarios/${s.id}`, { method: 'PATCH', body: { isReference: !s.isReference } });
      else if (kind === 'del') { if (window.confirm(`Delete "${s.name}"?`)) await api(`/scenarios/${s.id}`, { method: 'DELETE' }); }
    },
    onSuccess: () => { setMsg(''); refresh(); },
    onError: (e) => setMsg((e as Error).message),
  });

  return (
    <Page title="Saved Scenarios and Reports" subtitle={<>Everyone with access sees every scenario. Run server-side to store a result and export it as CSV or PDF (all results <Sim />). Reference scenarios are locked until unlocked.</>}>
      {msg && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{msg}</p>}
      {list.isLoading && <p>Loading…</p>}
      {list.data?.length === 0 && <Card><p className="text-sm muted">No saved scenarios yet. Build one in the Scenario Builder and press Save.</p></Card>}
      {list.data?.map((s) => {
        const run = runs[s.id];
        return (
          <Card key={s.id} title={<span>{s.name} {s.isReference && <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-teal-100 text-teal-900 dark:bg-teal-900/40 dark:text-teal-200">reference · locked</span>}</span>}
            right={<span className="muted text-xs">seed {s.seed} · {s.owner} · {new Date(s.createdAt).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })}</span>}>
            <p className="text-sm muted">{s.params.scenario.days} d · {s.params.scenario.profile} load · wind {s.params.scenario.windMean} m/s · PSH {s.params.scenario.psh} · {s.params.scenario.managementEnabled ? 'management ON' : 'management OFF'} · {s.params.scenario.faults.length} fault(s)</p>
            <div className="flex flex-wrap gap-2 mt-3">
              <Btn onClick={() => { setDesign(s.params.design); setScenario(s.params.scenario); nav('/scenario'); }}>Open in builder</Btn>
              <Btn kind="primary" onClick={() => act.mutate({ kind: 'run', s })}>Run on server</Btn>
              <Btn onClick={() => act.mutate({ kind: 'dup', s })}>Duplicate</Btn>
              <Btn onClick={() => act.mutate({ kind: 'ref', s })}>{s.isReference ? 'Unlock' : 'Lock as reference'}</Btn>
              <Btn onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/saved#${s.id}`); setMsg('Link copied (everyone with access can open it).'); }}>Copy link</Btn>
              <Btn kind="danger" onClick={() => act.mutate({ kind: 'del', s })} disabled={s.isReference}>Delete</Btn>
            </div>
            {run && (
              <div className="mt-3 text-sm">
                <b>Result</b> (simulated): PV {fmt(run.summary.ePv, 0)} Wh · wind {fmt(run.summary.eWind, 0)} Wh · LPSP {fmt(run.summary.lpsp, 3)} · essential outage {fmt(run.summary.essentialOutageHours)} h ·{' '}
                <a className="underline text-teal-700 dark:text-teal-400" href={`/api/runs/${run.runId}/series.csv`}>CSV</a> · <a className="underline text-teal-700 dark:text-teal-400" href={`/api/reports/${run.runId}.pdf`}>PDF report</a>
              </div>
            )}
          </Card>
        );
      })}
    </Page>
  );
}
