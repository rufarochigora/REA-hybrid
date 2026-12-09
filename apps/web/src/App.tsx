import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api, ApiError, setCsrf, type Me } from './lib/api';
import { useApp } from './lib/store';
import { Banner } from './components/ui';
import type { DesignParams } from '@hybrid/sim-core';
import Login, { NotAuthorised } from './pages/Login';
import Live from './pages/Live';
import ScenarioBuilder from './pages/ScenarioBuilder';
import Analysis from './pages/Analysis';
import TurbineComparison from './pages/TurbineComparison';
import DesignParameters from './pages/DesignParameters';
import Explainer from './pages/Explainer';
import { Protection, Sensors, TestProgramme, About } from './pages/Static';
import Training from './pages/Training';
import Saved from './pages/Saved';
import { Users, Audit } from './pages/Admin';

const NAV: [string, string][] = [
  ['/', 'Live System View'], ['/scenario', 'Scenario Builder'], ['/analysis', 'Analysis'], ['/turbines', 'Turbine Comparison'],
  ['/design', 'Design Parameters'], ['/explainer', 'Energy-Management Explainer'], ['/protection', 'Protection and Safety'],
  ['/sensors', 'Sensors and DAQ'], ['/tests', 'Test Programme'], ['/training', 'Training'], ['/saved', 'Saved Scenarios and Reports'],
  ['/users', 'Users'], ['/audit', 'Audit log'], ['/about', 'About / Method'],
];

export default function App() {
  const qc = useQueryClient();
  const { theme, toggleTheme, setDesign } = useApp();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me') });

  useEffect(() => { if (me.data) setCsrf(me.data.csrfToken); }, [me.data]);
  useEffect(() => {
    if (!me.data) return;
    api<{ version: number; params: DesignParams }[]>('/design-params').then((r) => { if (r[0]) setDesign(r[0].params, r[0].version); }).catch(() => undefined);
  }, [me.data, setDesign]);

  if (me.isLoading) return <div className="p-8">Loading…</div>;
  const err = me.error as ApiError | null;
  if (err?.status === 403) return <NotAuthorised />;
  if (!me.data) return (
    <Routes>
      <Route path="/not-authorised" element={<NotAuthorised />} />
      <Route path="*" element={<Login onDone={() => qc.invalidateQueries({ queryKey: ['me'] })} />} />
    </Routes>
  );
  const u = me.data.user;
  return (
    <div className="min-h-screen flex flex-col">
      <Banner />
      <div className="flex flex-1 min-h-0">
        <aside className="w-60 shrink-0 border-r line-b p-3 hidden md:block" aria-label="Main navigation">
          <div className="flex items-center gap-2 mb-3">
  <img src="/logo.png" alt="REA Hybrid Simulator logo" className="h-10 w-10 object-contain" />
  <span className="font-bold text-teal-700 dark:text-teal-400 leading-tight">REA Hybrid<br />Simulator</span>
</div>
          
          <nav className="flex flex-col gap-0.5">
            {NAV.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `px-2.5 py-1.5 rounded-md text-sm ${isActive ? 'bg-teal-700 text-white' : 'hover:bg-slate-200 dark:hover:bg-slate-800'}`}>{label}</NavLink>
            ))}
          </nav>
        </aside>
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="flex items-center justify-between gap-3 px-4 py-2 border-b line-b flex-wrap">
            <select className="md:hidden" aria-label="Go to page" onChange={(e) => { window.location.assign(e.target.value); }} defaultValue="">
              <option value="" disabled>Menu…</option>
              {NAV.map(([to, label]) => <option key={to} value={to}>{label}</option>)}
            </select>
            <div className="text-sm muted ml-auto">{u.email} <span className="ml-1 px-1.5 py-0.5 rounded bg-teal-700 text-white text-xs">admin</span> <span className="ml-1 px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-xs">{u.roleLabel}</span></div>
            <button className="card px-2 py-1 text-sm" onClick={toggleTheme} aria-label="Toggle light or dark theme">{theme === 'dark' ? 'Light' : 'Dark'} theme</button>
            <button className="card px-2 py-1 text-sm" onClick={async () => { await api('/auth/logout', { method: 'POST' }); qc.clear(); window.location.assign('/'); }}>Sign out</button>
          </header>
          <main className="p-4 flex-1 overflow-x-auto">
            <Routes>
              <Route path="/" element={<Live />} />
              <Route path="/scenario" element={<ScenarioBuilder />} />
              <Route path="/analysis" element={<Analysis />} />
              <Route path="/turbines" element={<TurbineComparison />} />
              <Route path="/design" element={<DesignParameters />} />
              <Route path="/explainer" element={<Explainer />} />
              <Route path="/protection" element={<Protection />} />
              <Route path="/sensors" element={<Sensors />} />
              <Route path="/tests" element={<TestProgramme />} />
              <Route path="/training" element={<Training />} />
              <Route path="/saved" element={<Saved />} />
              <Route path="/users" element={<Users />} />
              <Route path="/audit" element={<Audit />} />
              <Route path="/about" element={<About />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </main>
        </div>
      </div>
    </div>
  );
}
