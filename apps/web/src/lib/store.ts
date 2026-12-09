import { create } from 'zustand';
import { defaultDesign, defaultScenario, type DesignParams, type RunResult, type ScenarioSettings } from '@hybrid/sim-core';

interface State {
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  design: DesignParams;
  designVersion: number | null;
  setDesign: (d: DesignParams, v?: number | null) => void;
  scenario: ScenarioSettings;
  setScenario: (s: ScenarioSettings) => void;
  lastRun: RunResult | null;
  setLastRun: (r: RunResult | null) => void;
}

const stored = (typeof localStorage !== 'undefined' && localStorage.getItem('theme')) as 'light' | 'dark' | null;
const initial = stored ?? (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
if (typeof document !== 'undefined') document.documentElement.classList.toggle('dark', initial === 'dark');

export const useApp = create<State>((set, get) => ({
  theme: initial,
  toggleTheme: () => {
    const t = get().theme === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', t === 'dark');
    try { localStorage.setItem('theme', t); } catch { /* ignore */ }
    set({ theme: t });
  },
  design: defaultDesign(),
  designVersion: null,
  setDesign: (design, v = null) => set({ design, designVersion: v }),
  scenario: defaultScenario(),
  setScenario: (scenario) => set({ scenario }),
  lastRun: null,
  setLastRun: (lastRun) => set({ lastRun }),
}));
