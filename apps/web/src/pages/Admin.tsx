import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Btn, Card, Page } from '../components/ui';
import { api } from '../lib/api';
import { download } from '../lib/util';

interface U { id: string; email: string; name: string; roleLabel: string; active: boolean; lastLoginAt: string | null }
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-GB', { timeZone: 'Africa/Harare' }) : 'never');

export function Users() {
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<U[]>('/users') });
  const [f, setF] = useState({ email: '', name: '', roleLabel: 'engineer' });
  const [msg, setMsg] = useState('');
  const done = { onSuccess: () => { setMsg(''); qc.invalidateQueries({ queryKey: ['users'] }); }, onError: (e: unknown) => setMsg((e as Error).message) };
  const add = useMutation({ mutationFn: () => api('/users', { method: 'POST', body: f }), ...done, onSuccess: () => { setF({ email: '', name: '', roleLabel: 'engineer' }); done.onSuccess(); } });
  const patch = useMutation({ mutationFn: (a: { id: string; body: Partial<U> }) => api(`/users/${a.id}`, { method: 'PATCH', body: a.body }), ...done });
  return (
    <Page title="Users" subtitle="Invite-only. Everyone listed and active has identical full access; the role label is informational. Deactivating keeps history (nothing is deleted).">
      {msg && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{msg}</p>}
      <Card title="Allow-listed users">
        <div className="overflow-x-auto"><table className="t"><thead><tr><th>Email</th><th>Name</th><th>Role label</th><th>Status</th><th>Last sign-in</th><th /></tr></thead><tbody>
          {users.data?.map((u) => (<tr key={u.id}><td>{u.email}</td><td>{u.name}</td><td>{u.roleLabel}</td><td>{u.active ? 'active' : 'deactivated'}</td><td>{when(u.lastLoginAt)}</td>
            <td><Btn onClick={() => patch.mutate({ id: u.id, body: { active: !u.active } })}>{u.active ? 'Deactivate' : 'Reactivate'}</Btn></td></tr>))}
        </tbody></table></div>
      </Card>
      <Card title="Add a user">
        <form className="flex flex-wrap gap-3 items-end" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <label className="text-sm flex flex-col">Email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="text-sm flex flex-col">Name<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="text-sm flex flex-col">Role label<input required value={f.roleLabel} onChange={(e) => setF({ ...f, roleLabel: e.target.value })} /></label>
          <Btn type="submit" kind="primary">Add</Btn>
        </form>
      </Card>
    </Page>
  );
}

interface A { id: string; at: string; who: string | null; action: string; entity: string; entityId: string; meta: unknown; ip: string }
export function Audit() {
  const q = useQuery({ queryKey: ['audit'], queryFn: () => api<A[]>('/audit?limit=300') });
  const [filter, setFilter] = useState('');
  const rows = (q.data ?? []).filter((r) => !filter || `${r.who} ${r.action} ${r.entity}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Page title="Audit log" subtitle="Who did what and when (Africa/Harare time). Visible to every user. Secrets and request bodies are never logged.">
      <Card right={<div className="flex gap-2 no-print"><input placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} /><Btn onClick={() => q.refetch()}>Refresh</Btn><Btn onClick={() => download('audit-log.csv', 'time,who,action,entity,entityId,ip\n' + rows.map((r) => [r.at, r.who ?? '', r.action, r.entity, r.entityId, r.ip].join(',')).join('\n'))}>Export CSV</Btn></div>}>
        <div className="overflow-x-auto"><table className="t"><thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Entity</th><th>Details</th><th>IP</th></tr></thead><tbody>
          {rows.map((r) => (<tr key={r.id}><td className="whitespace-nowrap">{when(r.at)}</td><td>{r.who ?? '—'}</td><td>{r.action}</td><td>{r.entity} {r.entityId.slice(0, 8)}</td><td className="text-xs muted">{JSON.stringify(r.meta)}</td><td>{r.ip}</td></tr>))}
        </tbody></table></div>
      </Card>
    </Page>
  );
}
