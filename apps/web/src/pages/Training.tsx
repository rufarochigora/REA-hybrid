import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PRESETS } from '@hybrid/sim-core';
import { Btn, Card, Page } from '../components/ui';
import { useApp } from '../lib/store';

const EX = [
  { id: 'clear', title: '1. A normal sunny day', goal: 'See how PV, wind, battery and loads share the work over 24 hours.', steps: ['Load the exercise and press Play at 600×.', 'Watch the battery discharge in the evening (L1 lighting) and recharge by midday.', 'Click S1 to open the PV isolator and see what the battery does.'], q: { text: 'When PV is isolated at midday, where does the load energy come from?', opts: ['Wind and the battery', 'Nowhere, loads switch off immediately', 'The dump load RD'], ans: 0, why: 'The bus is shared: any generation still available plus the battery covers the loads until the battery floor is reached.' } },
  { id: 'cloudy', title: '2. A cloudy week with stress load', goal: 'Understand why the battery alone cannot carry the system for days.', steps: ['Load the exercise, run at 3600×.', 'Watch the true SoC fall over several days.', 'Note when management starts shedding L5/L6 and later L4.'], q: { text: 'Which loads does the manager shed first?', opts: ['L1 lighting', 'L5 pump and L6 test bank', 'L2 ESP32'], ans: 1, why: 'Tier 1 sheds the least important controllable loads first; L1 and L2 are essentials and go last.' } },
  { id: 'fault', title: '3. Fault drill', goal: 'See fail-safe behaviour: battery disconnect and ESP32 comms loss.', steps: ['Load the exercise and play until 10:00 on day 1.', 'The battery disconnects: observe K0 closing and the turbine braking.', 'At 14:00 the ESP32 comms are lost: K1–K3 open but L1 and charging continue.'], q: { text: 'Why does the turbine brake when the battery disconnects?', opts: ['The ESP32 commands it', 'CC2 has lost its battery reference and the normally-closed relay K0 closes (fail-safe)', 'The BMS spins it down'], ans: 1, why: 'Safety is in hardware: K0 is normally closed, so loss of power or reference brakes the rotor.' } },
  { id: 'stress', title: '4. Management ON vs OFF', goal: 'Quantify what load shedding buys you.', steps: ['Load the stress exercise.', 'Run it with “Energy management ON” ticked, then untick and Reset.', 'Compare essential outage hours on the Analysis page (Compare configurations: D vs E).'], q: { text: 'With management OFF, what protects the battery?', opts: ['Only hardware: LVD1 and the BMS', 'The ESP32 anyway', 'Nothing'], ans: 0, why: 'The ESP32 is never in a protection path. LVD1 disconnects loads at the critical level regardless.' } },
];

export default function Training() {
  const { scenario, setScenario } = useApp();
  const nav = useNavigate();
  const [ans, setAns] = useState<Record<string, number>>({});
  return (
    <Page title="Training" subtitle="Guided exercises with self-checks. Each loads a scenario into the Live System View.">
      {EX.map((e) => {
        const p = PRESETS.find((x) => x.id === (e.id === 'stress' ? 'cloudy' : e.id))!;
        const a = ans[e.id];
        return (
          <Card key={e.id} title={e.title} right={<Btn kind="primary" onClick={() => { setScenario(p.apply({ ...scenario, managementEnabled: true, faults: [] })); nav('/'); }}>Load into Live View</Btn>}>
            <p className="text-sm"><b>Goal:</b> {e.goal}</p>
            <ol className="list-decimal pl-5 text-sm mt-2 space-y-1">{e.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            <fieldset className="mt-3"><legend className="text-sm font-medium">Check yourself: {e.q.text}</legend>
              {e.q.opts.map((o, i) => <label key={o} className="block text-sm"><input type="radio" name={e.id} checked={a === i} onChange={() => setAns({ ...ans, [e.id]: i })} /> {o}</label>)}
            </fieldset>
            {a !== undefined && <p role="status" className={`text-sm mt-2 ${a === e.q.ans ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>{a === e.q.ans ? 'Correct. ' : 'Not quite. '}{e.q.why}</p>}
          </Card>
        );
      })}
    </Page>
  );
}
