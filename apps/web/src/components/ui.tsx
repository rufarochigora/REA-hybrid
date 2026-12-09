import type { ReactNode } from 'react';

export function Card({ title, children, right, className = '' }: { title?: ReactNode; children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <section className={`card p-4 ${className}`}>
      {(title || right) && (
        <div className="flex items-center justify-between mb-3 gap-2">
          {title && <h2 className="font-semibold text-base">{title}</h2>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export const Page = ({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) => (
  <div className="space-y-4">
    <div>
      <h1 className="text-2xl font-bold">{title}</h1>
      {subtitle && <p className="muted text-sm mt-1 max-w-4xl">{subtitle}</p>}
    </div>
    {children}
  </div>
);

export const Assumed = () => (
  <span className="ml-1 text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200" title="Assumed value: not measured, replace with measured data">assumed</span>
);
export const Sim = () => (
  <span className="ml-1 text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200">simulated</span>
);

export function Btn({ children, onClick, kind = 'default', disabled, title, type = 'button' }: { children: ReactNode; onClick?: () => void; kind?: 'default' | 'primary' | 'danger'; disabled?: boolean; title?: string; type?: 'button' | 'submit' }) {
  const cls = kind === 'primary' ? 'bg-teal-700 text-white hover:bg-teal-800' : kind === 'danger' ? 'bg-red-700 text-white hover:bg-red-800' : 'card hover:bg-slate-100 dark:hover:bg-slate-800';
  return <button type={type} title={title} disabled={disabled} onClick={onClick} className={`px-3 py-1.5 rounded-md text-sm font-medium disabled:opacity-50 ${cls}`}>{children}</button>;
}

export const Stat = ({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) => (
  <div className="card p-3">
    <div className="muted text-xs">{label}</div>
    <div className="text-xl font-semibold">{value}<span className="text-sm muted ml-1">{unit}</span></div>
    {note && <div className="muted text-xs mt-0.5">{note}</div>}
  </div>
);

export function Num({ label, value, onChange, min, max, step = 1, unit, assumed }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string; assumed?: boolean }) {
  return (
    <label className="flex flex-col text-sm gap-0.5">
      <span>{label}{unit ? <span className="muted"> ({unit})</span> : null}{assumed && <Assumed />}</span>
      <input type="number" value={Number.isFinite(value) ? value : ''} min={min} max={max} step={step} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </label>
  );
}

export const Banner = () => (
  <div role="status" className="bg-amber-600 text-white text-sm px-4 py-1.5 font-medium text-center">
    SIMULATION: values are modelled, not measured. The ESP32 energy manager is outside all protection paths.
  </div>
);

export const Note = ({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) => (
  <div className={`text-sm rounded-md p-3 border ${tone === 'warn' ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100' : 'line-b muted'}`}>{children}</div>
);
