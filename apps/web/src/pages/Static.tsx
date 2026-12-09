import { useMemo, useState } from 'react';
import { INA_CHANNELS, Simulation, TELEMETRY_FIELDS, defaultScenario, inaCurrent, telemetryRecord } from '@hybrid/sim-core';
import { Btn, Card, Note, Page, Sim } from '../components/ui';
import { useApp } from '../lib/store';
import { download } from '../lib/util';

const TBL = ({ head, rows }: { head: string[]; rows: (string | number)[][] }) => (
  <div className="overflow-x-auto"><table className="t"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
);

export function Protection() {
  const { design: d } = useApp();
  return (
    <Page title="Protection and Safety" subtitle="Hardware protects the system. The ESP32 only monitors and sheds loads: it is outside every protection path. This page is a teaching summary, not a certified safety case: have a competent engineer review the installed design.">
      <Card title="Protective devices">
        <TBL head={['Device', 'Rating / setting', 'Protects against', 'Notes']} rows={[
          ['F1', `${d.fuses.F1} A`, 'PV wiring fault / short', 'Between PV1 and CC1'], ['F2', `${d.fuses.F2} A`, 'CC1 output short', ''], ['F3', `${d.fuses.F3} A`, 'CC2 output short', ''],
          ['F4', `${d.fuses.F4} A`, 'Battery short circuit', `Battery ${d.battery.maxContA} A continuous / ${d.battery.maxPeakA} A peak`], ['F5–F9', 'branch fuses', 'Load wiring faults', 'F6 = ESP32 supply, F9 shared by L5 and L6 (assumed allocation)'],
          ['BMS (in BT1)', `over-V ${d.battery.bmsOverV} V; under-V; over-current; short-circuit; over-temperature; balancing`, 'Cell damage', 'Protection only, never control'],
          ['LVD1', `opens ${d.battery.lvdOpenV} V, closes ${d.battery.lvdCloseV} V`, 'Deep discharge', 'Hardware; independent of the ESP32'],
          ['K0 (NC)', 'closed when CC2 is unpowered or loses battery reference', 'Turbine overspeed with no load', 'Fail-safe brake'], ['RD dump', `${d.wind.dumpOhm} Ω, ${d.wind.dumpRatingW} W`, 'Wind over-voltage when battery is full', `${(d.cc1.absorbV ** 2 / d.wind.dumpOhm).toFixed(0)} W at ${d.cc1.absorbV} V`],
          ['S1–S4, SW-B', 'manual isolators / brake', 'Safe maintenance', 'Brake the turbine first'],
        ]} />
      </Card>
      <Card title="What happens when…  (fail-safe behaviour)">
        <TBL head={['Event', 'Result', 'Done by']} rows={[
          ['Battery disconnects', 'CC1 stops, CC2 drops out, K0 closes and brakes the turbine; loads lose power', 'Hardware'], ['Battery full', 'CC1 throttles; CC2 diverts wind surplus to RD', 'Hardware'],
          ['Battery very low', 'LVD1 opens and disconnects loads; ESP32 stays up to ~11.5 V then deep-sleeps', 'Hardware'], ['ESP32 fails or hangs', 'K1–K3 open (controllable loads drop); essential loads and charging continue', 'Hardware design'],
          ['Cell over-temperature', 'BMS cuts charge/discharge; ESP32 raises an alarm', 'BMS (+ ESP32 alarm)'], ['Wind gust over the trip limit', 'Brake trips', 'CC2 / K0'], ['Short circuit on a branch', 'That branch fuse blows', 'Fuse'],
        ]} />
      </Card>
      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Safe shutdown (illustrative order)"><ol className="list-decimal pl-5 text-sm space-y-1"><li>Close SW-B to brake the turbine; wait until it is stationary.</li><li>Open S2 (wind), then S1 (PV).</li><li>Switch off loads.</li><li>Open S3 (battery) last.</li><li>Verify with a meter that the bus is dead before touching anything.</li></ol></Card>
        <Card title="Safe start-up (illustrative order)"><ol className="list-decimal pl-5 text-sm space-y-1"><li>Check everything visually; all loads off; SW-B closed (turbine braked).</li><li>Close S3 so CC1/CC2 see the battery first.</li><li>Close S1, confirm PV charging on the display.</li><li>Close S2, then release SW-B.</li><li>Enable loads one at a time.</li></ol></Card>
      </div>
      <Card title="Main hazards"><ul className="list-disc pl-5 text-sm space-y-1"><li><b>Lithium battery:</b> short-circuit current and fire; keep F4 and the BMS; never bypass protections.</li><li><b>Rotating blades and working at height:</b> brake and isolate before any work; guyed tilt-up mast.</li><li><b>PV is always live in daylight:</b> open S1 and cover the panel for work.</li><li><b>DC arcs:</b> use DC-rated isolators and fuses; do not open load-carrying circuits.</li><li><b>Lightning, rain, hot cables:</b> earthing and enclosure ratings matter.</li></ul><Note tone="warn"><span className="mt-2 block">Simulated protection behaviour here illustrates the design intent. It does not replace commissioning tests on the real hardware.</span></Note></Card>
    </Page>
  );
}

export function Sensors() {
  const { design } = useApp();
  const [amps, setAmps] = useState(3.7);
  const rows = useMemo(() => {
    const sim = new Simulation({ design, scenario: { ...defaultScenario(), days: 1, stepMin: 30 } });
    const out: ReturnType<typeof telemetryRecord>[] = [];
    while (!sim.done) out.push(telemetryRecord(sim.step()));
    return out;
  }, [design]);
  const csv = () => download('simulated-telemetry.csv', `# SIMULATED telemetry, same fields as the ESP32 SD log\n${TELEMETRY_FIELDS.join(',')}\n${rows.map((r) => TELEMETRY_FIELDS.map((f) => r[f]).join(',')).join('\n')}`);
  return (
    <Page title="Sensors and DAQ" subtitle={<>How the ESP32 measures the system, and what a quantised reading looks like. Telemetry below is <Sim />; real logs will use the same field names so measured data can be loaded back for comparison.</>}>
      <Card title="INA226 current/voltage monitors">
        <TBL head={['I²C', 'Channel', 'Shunt', 'Current resolution', 'Reading for your test current']} rows={INA_CHANNELS.map((c) => { const q = inaCurrent(amps, c.shuntMOhm); return [c.addr, c.name, `${c.shuntMOhm} mΩ`, `${q.lsbmA.toFixed(3)} mA/LSB`, `${q.amps.toFixed(3)} A (${q.shuntmV.toFixed(2)} mV)`]; })} />
        <label className="text-sm mt-3 flex items-center gap-2">Test current (A)<input type="number" step={0.1} value={amps} onChange={(e) => setAmps(parseFloat(e.target.value))} style={{ width: 90 }} /></label>
        <p className="muted text-xs mt-1">Shunt-voltage LSB is 2.5 µV with ±81.92 mV full scale, so a 2 mΩ shunt saturates near 41 A. A 5 mA offset drifts the SoC estimate by 0.12 Ah per day until the next full-charge resync.</p>
      </Card>
      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Other sensors"><ul className="list-disc pl-5 text-sm space-y-1"><li><b>ADS1115:</b> anemometer, turbine DC voltage, spare analogue channels.</li><li><b>DS18B20:</b> battery and ambient temperature.</li><li><b>Anemometer:</b> wind speed for the comparison with the turbine power curve.</li><li><b>Reference cell (Sh6, 0.1 Ω):</b> irradiance proxy.</li><li><b>RTC:</b> timestamps; <b>SD card:</b> 10 s logs; <b>OLED:</b> local display.</li></ul></Card>
        <Card title="Calibration checklist"><ol className="list-decimal pl-5 text-sm space-y-1"><li>Zero every current channel with the circuit open; record the offset.</li><li>Compare each channel with a reference meter at 3 or more currents.</li><li>Verify the battery voltage against a calibrated meter.</li><li>Check anemometer against a handheld reference.</li><li>Record all results in the test sheets before trusting any log.</li></ol></Card>
      </div>
      <Card title="Simulated telemetry (30-minute rows shown)" right={<Btn onClick={csv}>Download CSV (simulated)</Btn>}>
        <div className="overflow-auto max-h-96"><table className="t text-xs"><thead><tr>{TELEMETRY_FIELDS.map((f) => <th key={f}>{f}</th>)}</tr></thead><tbody>{rows.slice(0, 48).map((r, i) => <tr key={i}>{TELEMETRY_FIELDS.map((f) => <td key={f}>{r[f]}</td>)}</tr>)}</tbody></table></div>
      </Card>
    </Page>
  );
}

const TESTS: { id: string; title: string; aim: string; steps: string[]; record: string[]; safety: string }[] = [
  { id: '0', title: 'Test 0: Instrument and battery baseline', aim: 'Calibrate sensors and characterise the battery before any generation test.', steps: ['Zero and calibrate all INA226 channels (Sensors page checklist).', 'Charge the battery to full; log the voltage when the absorption current tapers.', 'Apply a known load and log discharge voltage and current for the OCV/SoC curve.', 'Check LVD1 open/close voltages with a bench supply.'], record: ['Offsets per channel', 'V vs SoC points', 'LVD1 thresholds', 'Battery internal resistance'], safety: 'Fuse the bench set-up; never short the battery.' },
  { id: 'A', title: 'Test A: Solar only', aim: 'Measure PV energy and compare with the simulated 400–440 Wh/day at 5 PSH.', steps: ['Open S2, close SW-B (wind isolated and braked).', 'Run the baseline load for at least 3 days.', 'Log G, PV power, battery SoC.'], record: ['Daily E_pv', 'Peak sun hours measured', 'Load served', 'Charge current maximum'], safety: 'PV is live in daylight.' },
  { id: 'B', title: 'Test B: Wind only', aim: 'Measure turbine power against wind speed and compare with the (assumed) power curve.', steps: ['Open S1. Run the turbine in natural wind, or use a fan for a lab check.', 'Log wind speed and turbine power; build a binned power curve.'], record: ['Binned power curve', 'Cut-in speed', 'Brake behaviour', 'Dump-load events'], safety: 'A lab fan gives a non-representative flow (turbulence, wake): treat results as indicative only. Rotating blades: guard the area.' },
  { id: 'C', title: 'Test C: Solar plus wind', aim: 'See how the two sources complement each other over time of day.', steps: ['Run both sources into the same loads.', 'Log both source powers across several days.'], record: ['Hourly E_pv and E_wind', 'Correlation of sun and wind', 'Wind share'], safety: 'As tests A and B.' },
  { id: 'D', title: 'Test D: Hybrid with battery, management OFF', aim: 'Show how the battery bridges generation gaps with only the hardware LVD as protection.', steps: ['Disable load shedding (ESP32 in monitor-only mode).', 'Run the stress profile, ideally through a low-generation spell.'], record: ['Minimum SoC', 'LVD1 events', 'Essential-load outage hours', 'Unserved energy'], safety: 'Expect LVD1 trips: confirm loads reconnect at 12.8 V.' },
  { id: 'E', title: 'Test E: Hybrid with battery, management ON', aim: 'Quantify the benefit of tiered load shedding against test D under similar weather.', steps: ['Enable shedding tiers and 5-minute dwell.', 'Repeat the test D profile.'], record: ['Shed events and timings', 'Essential outage hours vs D', 'SoC estimate error vs measured', 'Resync events'], safety: 'The manager only commands relays K1–K3.' },
];

export function TestProgramme() {
  return (
    <Page title="Test Programme" subtitle="The hardware tests that will replace assumptions with measurements. Outline only: confirm details against the project proposal. Use the print button for blank data sheets.">
      <div className="no-print"><Btn kind="primary" onClick={() => window.print()}>Print blank data sheets</Btn></div>
      {TESTS.map((t) => (
        <Card key={t.id} title={t.title} className="print-sheet">
          <p className="text-sm"><b>Aim:</b> {t.aim}</p>
          <div className="grid md:grid-cols-2 gap-4 mt-2"><div><b className="text-sm">Procedure</b><ol className="list-decimal pl-5 text-sm space-y-1">{t.steps.map((s) => <li key={s}>{s}</li>)}</ol></div><div><b className="text-sm">Record</b><ul className="list-disc pl-5 text-sm space-y-1">{t.record.map((s) => <li key={s}>{s}</li>)}</ul></div></div>
          <p className="text-sm mt-2"><b>Safety:</b> {t.safety}</p>
          <table className="t mt-3"><thead><tr><th>Date / time</th><th>V_bat</th><th>I_pv</th><th>I_wind</th><th>I_load</th><th>G / wind</th><th>SoC est</th><th>Notes</th></tr></thead><tbody>{Array.from({ length: 6 }, (_, i) => <tr key={i}>{Array.from({ length: 8 }, (_, j) => <td key={j}>&nbsp;<br />&nbsp;</td>)}</tr>)}</tbody></table>
        </Card>
      ))}
    </Page>
  );
}

export function About() {
  return (
    <Page title="About / Method" subtitle="What the simulator models, what it assumes, and what it cannot tell you.">
      <Card title="Purpose"><p className="text-sm">A visual, repeatable simulation of the REA 100 W solar + 100 W wind + 20 Ah LiFePO₄ DC hybrid test rig, to understand behaviour before and alongside the hardware tests. It supports the research question: <i>how much does adding wind improve availability and utilisation compared with solar-only generation, under typical Zimbabwean conditions?</i> The sixth configuration “S” (solar + battery) is the baseline for that comparison.</p></Card>
      <Card title="Models"><ul className="list-disc pl-5 text-sm space-y-1.5">
        <li><b>Sun:</b> Meinel clear-sky model on the tilted plane (19.5°S, 1,400 m, 17° tilt facing north) × a daily clearness factor drawn from a Beta distribution and scaled so the average equals the chosen peak sun hours × hourly noise.</li>
        <li><b>PV:</b> P = P_stc·(G/1000)·[1−0.004(T_c−25)]·0.97·0.96·0.98 with T_c = T_a + 0.03·G.</li>
        <li><b>Wind:</b> hourly Weibull (k = 2) with autocorrelation 0.92 and a diurnal factor, interpolated to the time step. WT1 uses the cubic-minus-offset curve from 3 m/s to 100 W at 10.5 m/s; archetypes use ½ρA·v³·Cp·η with Cp(λ), capped at rated power. CC2 efficiency 0.88 is applied to every turbine.</li>
        <li><b>Battery:</b> OCV(SoC) curve plus I·R, charge/discharge efficiency 0.97, 20 A current cap, taper above 95 %, SoC floor at the critical level, hysteretic LVD1.</li>
        <li><b>ESP32:</b> coulomb-counting SoC estimate (can drift with sensor offset; resyncs to 100 % after 10 min at absorption), tiered shedding with 15-point hysteresis and 5-minute dwell, driven by the <i>estimated</i> SoC.</li>
        <li><b>Energy balance:</b> every step satisfies generation = direct + to-battery + curtailed + dumped, and served = direct + from-battery. The test suite checks this at 1, 15 and 60 minute steps.</li>
      </ul></Card>
      <Card title="Modelling decisions and simplifications">
        <ul className="list-disc pl-5 text-sm space-y-1.5">
          <li>Loads are all-or-nothing: a load is served in full or not at all, in priority order.</li>
          <li>“Unserved energy” counts every demanded Wh not delivered (shed + involuntary); shed energy is reported separately.</li>
          <li>With no battery (configs A–C) loads are served directly from generation in priority order.</li>
          <li>Surplus wind is dumped into RD first (up to its rating); any remainder and PV surplus are curtailed.</li>
          <li>Design autonomy uses η_d = 0.95 (proposal), the simulation battery uses 0.97 (ESP32 setting).</li>
          <li>Solar time is taken equal to clock time; the optional 150 W inverter (S4) is drawn but not modelled.</li>
          <li>Generation class: low if generation &lt; load, medium below twice the load, otherwise high (assumed).</li>
        </ul>
      </Card>
      <Card title="Assumed, not measured"><ul className="list-disc pl-5 text-sm space-y-1"><li>Turbine power curve and all generic turbine archetypes.</li><li>Clearness-index distribution and wind statistics (mean speed, Weibull shape, autocorrelation).</li><li>Air density by altitude, battery OCV curve and internal resistance, CC2 efficiency, drive-train efficiency.</li></ul><p className="text-sm mt-2">These carry an “assumed” tag in the interface and are meant to be replaced by measured data from the test programme.</p></Card>
      <Note tone="warn">Not a certified design, safety, or grid-compliance tool. Every output is simulated. Times are Africa/Harare (UTC+2).</Note>
    </Page>
  );
}
