import { useMemo, useState } from 'react';
import { Simulation, defaultScenario, type StepRecord } from '@hybrid/sim-core';
import { Card, Page, Sim } from '../components/ui';
import { useApp } from '../lib/store';

const NODES: [string, string, number, number][] = [
  ['read', 'Read sensors every 10 s (INA226 ×6, ADS1115, DS18B20)', 20, 20], ['valid', 'Validate: reject implausible readings', 20, 90], ['soc', 'Estimate SoC (coulomb counting, resync at absorption)', 20, 160],
  ['class', 'Classify generation: low / medium / high vs load', 20, 230], ['abn', 'Abnormal? faults, over-temperature, over-current', 20, 300], ['tier', 'Choose tier from estimated SoC (with hysteresis)', 20, 370],
  ['dwell', 'Minimum dwell (5 min) since last change?', 20, 440], ['act', 'Command relays K1–K3: shed or restore', 20, 510], ['log', 'Log to SD card, update OLED', 20, 580],
];

export default function Explainer() {
  const { design } = useApp();
  const recs = useMemo(() => {
    const sc = { ...defaultScenario(), days: 4, stepMin: 5, profile: 'stress' as const, psh: 2.2, clearnessA: 2, clearnessB: 3, windMean: 3, initialSoc: 0.62, managementEnabled: true };
    const sim = new Simulation({ design, scenario: sc });
    const out: StepRecord[] = [];
    while (!sim.done) out.push(sim.step());
    return out;
  }, [design]);
  const [i, setI] = useState(0);
  const r = recs[i];
  const m = design.management;
  const marks = [[m.criticalSoc, 'Critical'], [m.tier3Shed, 'Tier 3 (L3)'], [m.tier2Shed, 'Tier 2 (L4)'], [m.tier1Shed, 'Tier 1 (L5, L6)']] as [number, string][];
  const active = new Set(['read', 'valid', 'soc', 'class', 'abn', 'tier', 'log']);
  if (r.mgmtAction === 3) active.add('dwell'); else if (r.mgmtAction) { active.add('dwell'); active.add('act'); }
  const lastChange = [...recs.slice(0, i + 1)].reverse().find((x) => x.mgmtAction === 1 || x.mgmtAction === 2);

  return (
    <Page title="Energy-Management Explainer" subtitle={<>The ESP32 rule-based decision loop, step by step, on a simulated low-sun stress scenario (<Sim />). Drag the slider and watch which stages act. The manager only sheds loads: it is not in any protection path.</>}>
      <Card>
        <div className="flex items-center gap-3"><span className="text-sm w-20">Time</span><input className="flex-1" type="range" min={0} max={recs.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Scenario time" /><span className="text-sm w-36 text-right">day {(r.t / 1440 + 1).toFixed(2)}</span></div>
      </Card>
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Decision flow">
          <svg viewBox="0 0 480 650" className="w-full" role="img" aria-label="Energy-management flow chart">
            {NODES.map(([id, label, x, y], k) => (<g key={id}>
              {k > 0 && <line x1={250} y1={y - 20} x2={250} y2={y} stroke="var(--muted)" strokeWidth={2} />}
              <rect x={x} y={y} width={440} height={50} rx={8} className="card" fill={active.has(id) ? (id === 'act' ? '#7c3aed' : '#0f766e') : 'var(--card)'} stroke="var(--ink)" opacity={active.has(id) ? 1 : 0.55} />
              <text x={x + 220} y={y + 29} textAnchor="middle" fontSize={13} style={{ fill: active.has(id) ? '#fff' : 'var(--ink)' }}>{label}</text>
            </g>))}
          </svg>
        </Card>
        <div className="space-y-4">
          <Card title="Now">
            <table className="t"><tbody>
              <tr><td>Estimated SoC</td><td><b>{(r.socEst * 100).toFixed(1)} %</b> (true {(r.socTrue * 100).toFixed(1)} %)</td></tr>
              <tr><td>Generation class</td><td>{['low', 'medium', 'high'][r.genClass]} ({r.pGen.toFixed(0)} W vs {r.pDemand.toFixed(0)} W)</td></tr>
              <tr><td>Management tier</td><td><b>{r.tier}</b> {r.tier ? '(loads shed)' : '(all loads allowed)'}</td></tr>
              <tr><td>This step</td><td>{['no change', 'SHED event', 'RESTORE event', 'change wanted but held by dwell timer'][r.mgmtAction]}</td></tr>
              <tr><td>Last change</td><td>{lastChange ? `${lastChange.mgmtAction === 1 ? 'shed' : 'restored'} at day ${(lastChange.t / 1440 + 1).toFixed(2)}` : 'none yet'}</td></tr>
              <tr><td>Relays K1 / K2 / K3</td><td>{r.k1 ? 'on' : 'off'} / {r.k2 ? 'on' : 'off'} / {r.k3 ? 'on' : 'off'}</td></tr>
              <tr><td>LVD1 (hardware)</td><td>{r.lvd ? 'OPEN' : 'closed'}</td></tr>
            </tbody></table>
          </Card>
          <Card title="Threshold ladder">
            <svg viewBox="0 0 480 90" className="w-full" role="img" aria-label="SoC thresholds with current estimated SoC">
              <rect x={10} y={30} width={460} height={20} fill="var(--card)" stroke="var(--ink)" />
              <rect x={10} y={30} width={460 * r.socEst} height={20} fill={r.tier ? '#d97706' : '#16a34a'} />
              {marks.map(([v, l]) => (<g key={l}><line x1={10 + 460 * v} y1={22} x2={10 + 460 * v} y2={58} stroke="#dc2626" strokeWidth={2} /><text x={10 + 460 * v} y={72 + (l.startsWith('Tier 1') ? 12 : 0)} fontSize={9} textAnchor="middle">{l} {Math.round(v * 100)}%</text></g>))}
              <text x={10 + 460 * r.socEst} y={18} fontSize={10} textAnchor="middle" fontWeight={700}>est {(r.socEst * 100).toFixed(0)}%</text>
            </svg>
            <p className="muted text-xs mt-1">Loads are restored {(m.restoreMargin * 100).toFixed(0)} points above their shed threshold (hysteresis), and no change happens within {m.dwellMin} minutes of the last one.</p>
          </Card>
          <Card title="Shed order">
            <ol className="list-decimal pl-5 text-sm space-y-1"><li>SoC below {m.tier1Shed * 100}%: shed L5 pump and L6 test bank.</li><li>Below {m.tier2Shed * 100}%: shed L4 fan.</li><li>Below {m.tier3Shed * 100}%: shed L3 USB/comms.</li><li>At or below {m.criticalSoc * 100}%: critical. LVD1 (hardware) disconnects to protect the battery; L1 lighting and L2 ESP32 are last.</li></ol>
          </Card>
        </div>
      </div>
    </Page>
  );
}
