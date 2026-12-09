import type { DesignParams, LoadDef, StepRecord, TurbineModel } from '@hybrid/sim-core';
import { Rotor } from './Rotor';

type Tone = 'ok' | 'warn' | 'fault' | 'shed' | '';
const W = (x: number) => `${x < 10 ? x.toFixed(1) : x.toFixed(0)} W`;

function Flow({ d, watts, color, rev = false }: { d: string; watts: number; color: string; rev?: boolean }) {
  if (watts < 0.4) return <path d={d} className="wire" opacity={0.5} />;
  const sw = Math.min(9, 2 + Math.sqrt(watts) * 0.45);
  const dur = Math.max(0.35, 2.6 / (0.3 + watts / 25));
  return (<>
    <path d={d} className="wire" />
    <path d={d} className={`flow ${rev ? 'rev' : ''}`} stroke={color} strokeWidth={sw} style={{ animationDuration: `${dur.toFixed(2)}s` }} />
  </>);
}

function Box({ x, y, w, h, title, lines, tone = '', tip }: { x: number; y: number; w: number; h: number; title: string; lines?: string[]; tone?: Tone; tip?: string }) {
  return (
    <g>
      <rect className={`box ${tone}`} x={x} y={y} width={w} height={h} rx={6} />
      <text x={x + w / 2} y={y + 15} textAnchor="middle" fontSize={11} fontWeight={700}>{title}</text>
      {lines?.map((l, i) => <text key={i} x={x + w / 2} y={y + 29 + i * 12} textAnchor="middle" fontSize={10}>{l}</text>)}
      {tip && <title>{tip}</title>}
    </g>
  );
}

function Fuse({ x, y, id, amps, blown }: { x: number; y: number; id: string; amps: number; blown?: boolean }) {
  return (
    <g>
      <rect x={x} y={y - 6} width={30} height={12} rx={2} fill="var(--card)" stroke={blown ? '#dc2626' : 'var(--ink)'} strokeWidth={1.3} />
      <text x={x + 15} y={y + 3.5} textAnchor="middle" fontSize={8}>{id}</text>
      <text x={x + 15} y={y + 18} textAnchor="middle" fontSize={8} className="muted">{amps} A</text>
      <title>{`${id}: fuse ${amps} A (hardware protection)`}</title>
    </g>
  );
}

function Sw({ x, y, id, closed, label, onClick }: { x: number; y: number; id: string; closed: boolean; label: string; onClick?: () => void }) {
  return (
    <g className={onClick ? 'clickable' : ''} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
       onKeyDown={(e) => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }} aria-label={`${label}: ${closed ? 'closed' : 'open'}${onClick ? ', activate to toggle' : ''}`}>
      <rect className="box" x={x} y={y - 9} width={32} height={18} rx={4} />
      <circle cx={x + 8} cy={y} r={3.5} fill={closed ? '#15803d' : '#dc2626'} />
      <text x={x + 21} y={y + 3.5} textAnchor="middle" fontSize={9} fontWeight={700}>{id}</text>
      <text x={x + 16} y={y + 22} textAnchor="middle" fontSize={8} className="muted">{closed ? 'closed' : 'OPEN'}</text>
      <title>{`${label} - ${closed ? 'closed' : 'OPEN'}${onClick ? ' (click to toggle)' : ''}`}</title>
    </g>
  );
}

const LOAD_ROWS: Record<string, { y: number; relay: string | null }> = { L1: { y: 110, relay: null }, L3: { y: 230, relay: null }, L4: { y: 350, relay: 'K1' }, L5: { y: 470, relay: 'K2' }, L6: { y: 590, relay: 'K3' } };
const stateTone = (s: string): Tone => (s === 'on' ? 'ok' : s === 'shed' || s === 'relay' ? 'shed' : s === 'unserved' || s === 'lvd' || s === 'dead' ? 'fault' : '');

export interface SchematicProps {
  rec: StepRecord | null;
  design: DesignParams;
  turbine: TurbineModel;
  onToggle?: (id: string) => void;
  label?: string;
}

export default function Schematic({ rec, design, turbine, onToggle, label }: SchematicProps) {
  const d = design;
  const r = rec;
  const hod = r?.hod ?? 12;
  const day = r?.day ?? 0;
  const cloud = r ? Math.min(1, Math.max(0, 1 - r.G / Math.max(1, r.gClear))) : 0;
  const isDay = hod >= 6 && hod <= 18.5;
  const sunX = 30 + ((Math.min(18.5, Math.max(6, hod)) - 6) / 12.5) * 310;
  const sunY = 120 - Math.sin(((hod - 6) / 12.5) * Math.PI) * 78;
  const loadById = new Map<string, LoadDef>(d.loads.map((l) => [l.id, l]));
  const t = (id: string) => (onToggle ? () => onToggle(id) : undefined);
  const iso = r?.isolators ?? { s1: true, s2: true, s3: true, s4: false, swB: false };
  const soc = r?.socTrue ?? 0.8;
  const batTone: Tone = !r ? 'ok' : r.aTemp ? 'fault' : r.lvd ? 'fault' : r.socTrue < 0.35 ? 'warn' : 'ok';
  const lvdOpen = !!r?.lvd;
  const clock = `Day ${day + 1}  ${String(Math.floor(hod)).padStart(2, '0')}:${String(Math.floor((hod % 1) * 60)).padStart(2, '0')}`;
  const loadServedSum = r ? Object.entries(r.served).filter(([id]) => id !== 'L2').reduce((a, [, v]) => a + v, 0) : 0;
  const pBat = r?.pBat ?? 0;

  return (
    <svg className="sch w-full" viewBox="0 0 1240 700" role="img" aria-label={`Single-line schematic of the simulated 12.8 V DC solar-wind hybrid system. ${label ?? ''}`}>
      <title>Simulated 12.8 V DC solar-wind hybrid system</title>
      {/* ---- sky */}
      <rect x={20} y={10} width={340} height={125} rx={8} fill={isDay ? '#bae6fd' : '#1e293b'} opacity={0.85} />
      {isDay ? <circle cx={sunX} cy={sunY} r={14} fill="#fbbf24" stroke="#d97706" /> : <circle cx={300} cy={40} r={10} fill="#e2e8f0" />}
      {[[80, 40, 1], [190, 28, 0.8], [270, 52, 0.9]].map(([cx, cy, s], i) => <g key={i} opacity={isDay ? 0.15 + 0.85 * cloud : 0.15 + 0.5 * cloud}><ellipse cx={cx} cy={cy} rx={30 * s} ry={10 * s} fill="#cbd5e1" /><ellipse cx={cx + 14} cy={cy - 6} rx={18 * s} ry={9 * s} fill="#e2e8f0" /></g>)}
      <text x={30} y={26} fontSize={11} fill="#0f172a" style={{ fill: isDay ? '#0f172a' : '#e2e8f0' }}>{clock}</text>
      <text x={30} y={126} fontSize={10} style={{ fill: isDay ? '#0f172a' : '#e2e8f0' }}>G {r ? r.G.toFixed(0) : '–'} W/m² · Ta {r ? r.Ta.toFixed(1) : '–'} °C · wind {r ? r.v.toFixed(1) : '–'} m/s</text>
      <g opacity={0.8} style={{ stroke: isDay ? '#0369a1' : '#94a3b8' }}>{[0, 1, 2].map((i) => <path key={i} d={`M${240 + i * 8},${95 + i * 8} h46 m-8,-4 l8,4 l-8,4`} fill="none" strokeWidth={1.5} />)}</g>

      {/* ---- PV chain */}
      <g>
        <rect x={40} y={150} width={110} height={80} rx={4} fill="#1e3a8a" stroke="var(--ink)" />
        {[1, 2, 3].map((i) => <line key={i} x1={40 + i * 27.5} y1={150} x2={40 + i * 27.5} y2={230} stroke="#93c5fd" strokeWidth={0.8} />)}
        {[1, 2].map((i) => <line key={i} x1={40} y1={150 + i * 26.7} x2={150} y2={150 + i * 26.7} stroke="#93c5fd" strokeWidth={0.8} />)}
        <text x={95} y={246} textAnchor="middle" fontSize={11} fontWeight={700}>PV1 {d.pv.pStcW} Wp</text>
        <text x={95} y={259} textAnchor="middle" fontSize={10}>{r ? W(r.pvAvail) : '–'} avail · tilt {d.pv.tiltDeg}° N</text>
        <title>{`PV1: Vmp ${d.pv.vmp} V, Imp ${d.pv.imp} A, Voc ${d.pv.voc} V`}</title>
      </g>
      <Flow d="M150,190 H520" watts={r?.pPv ?? 0} color="#d97706" />
      <Sw x={165} y={190} id="S1" closed={iso.s1} label="Isolator S1 (PV)" onClick={t('S1')} />
      <Fuse x={215} y={190} id="F1" amps={d.fuses.F1} />
      <Box x={265} y={162} w={100} h={56} title="CC1 MPPT" lines={[`${d.cc1.ratedA} A · ${d.cc1.absorbV}/${d.cc1.floatV} V`, r ? W(r.pPv) : '–']} tone={r?.pPv ? 'ok' : iso.s1 ? '' : 'warn'} tip="CC1: MPPT solar charge controller, blocks reverse current. Hardware regulation." />
      <Fuse x={385} y={190} id="F2" amps={d.fuses.F2} />
      <rect x={415} y={181} width={22} height={18} rx={3} fill="var(--card)" stroke="var(--ink)" /><text x={426} y={193} textAnchor="middle" fontSize={8} fontWeight={700}>Sh1</text>

      {/* ---- wind chain */}
      <g transform="translate(90,320)">
        <line x1={0} y1={0} x2={0} y2={115} stroke="var(--ink)" strokeWidth={4} />
        <Rotor archetype={turbine.archetype as 'wt1'} diameterM={turbine.rotorDiameterM} rpm={iso.s2 ? r?.rotorRpm ?? 0 : (r?.rotorRpm ?? 0)} braked={!!r?.k0} heightM={turbine.heightM} />
        <title>{`${turbine.name}: rotor ${turbine.rotorDiameterM.toFixed(2)} m, ${r ? r.rotorRpm.toFixed(0) : 0} rpm${r?.k0 ? ' (BRAKED)' : ''}. Curve is assumed.`}</title>
      </g>
      <text x={20} y={468} fontSize={11} fontWeight={700}>WT1 · {turbine.name.length > 30 ? turbine.name.slice(0, 29) + '…' : turbine.name}</text>
      <text x={20} y={481} fontSize={10}>{r ? W(r.windAvail) : '–'} avail · {r ? r.v.toFixed(1) : '–'} m/s · {r ? r.rotorRpm.toFixed(0) : 0} rpm</text>
      <Flow d="M100,430 H520" watts={r?.pWind ?? 0} color="#0369a1" />
      <Sw x={125} y={430} id="SW-B" closed={iso.swB} label="Manual brake switch SW-B (closed = turbine braked)" onClick={t('SWB')} />
      <Sw x={185} y={430} id="S2" closed={iso.s2} label="Isolator S2 (wind)" onClick={t('S2')} />
      <Box x={255} y={402} w={110} h={56} title="CC2 wind ctrl" lines={[`rect · regulator · ${d.wind.maxChargeA} A`, r ? W(r.pWind) : '–']} tone={r?.k0 ? 'warn' : r?.pWind ? 'ok' : ''} tip="CC2: three-phase rectifier, voltage regulation, dump-load output to RD, normally-closed brake relay K0." />
      <Box x={265} y={366} w={90} h={26} title={r?.k0 ? 'K0 BRAKED' : 'K0 released'} tone={r?.k0 ? 'warn' : 'ok'} tip="K0: normally-closed brake relay. Shorts the turbine phases if CC2 loses its battery reference or is unpowered (fail-safe)." />
      <Fuse x={385} y={430} id="F3" amps={d.fuses.F3} />
      <rect x={440} y={421} width={22} height={18} rx={3} fill="var(--card)" stroke="var(--ink)" /><text x={451} y={433} textAnchor="middle" fontSize={8} fontWeight={700}>Sh2</text>
      {/* dump load */}
      <Flow d="M310,458 V505" watts={r?.pDump ?? 0} color="#be123c" />
      <g>
        <path d="M310,505 l-10,6 l20,8 l-20,8 l20,8 l-10,6" fill="none" stroke={r?.rd ? '#dc2626' : 'var(--ink)'} strokeWidth={r?.rd ? 3 : 1.6} />
        {r?.rd ? <circle cx={310} cy={531} r={26} fill="#ef4444" opacity={0.25} /> : null}
        <text x={310} y={566} textAnchor="middle" fontSize={11} fontWeight={700}>RD {d.wind.dumpOhm} Ω · {d.wind.dumpRatingW} W</text>
        <text x={310} y={579} textAnchor="middle" fontSize={10}>{r?.rd ? `dumping ${W(r.pDump)}` : 'idle'}</text>
        <title>RD: dump load. Diverts surplus wind energy when the battery is full.</title>
      </g>

      {/* ---- bus */}
      <line x1={520} y1={130} x2={520} y2={545} stroke="#b91c1c" strokeWidth={7} strokeLinecap="round" />
      <line x1={532} y1={130} x2={532} y2={545} stroke="#475569" strokeWidth={4} strokeLinecap="round" />
      <text x={526} y={122} textAnchor="middle" fontSize={11} fontWeight={700}>BB1 (+) / BB2 (−) · 12.8 V DC bus</text>
      <text x={526} y={560} textAnchor="middle" fontSize={11}>{r && r.vBat ? `${r.vBat.toFixed(2)} V` : 'no battery'}</text>

      {/* ---- battery branch */}
      <Flow d="M532,520 H660" watts={Math.abs(pBat)} color="#7c3aed" rev={pBat < 0} />
      <Fuse x={555} y={520} id="F4" amps={d.fuses.F4} />
      <Sw x={603} y={520} id="S3" closed={iso.s3} label="Isolator S3 (battery)" onClick={t('S3')} />
      <g>
        <rect className={`box ${batTone}`} x={660} y={470} width={130} height={120} rx={6} />
        <rect x={672} y={505} width={30} height={72} fill="none" stroke="var(--ink)" />
        <rect x={672} y={505 + 72 * (1 - soc)} width={30} height={72 * soc} fill={soc < 0.35 ? '#d97706' : '#16a34a'} />
        <text x={725} y={486} textAnchor="middle" fontSize={11} fontWeight={700}>BT1 LiFePO₄</text>
        <text x={748} y={523} textAnchor="middle" fontSize={11} fontWeight={700}>{(soc * 100).toFixed(0)} %</text>
        <text x={748} y={538} textAnchor="middle" fontSize={9}>est {r ? (r.socEst * 100).toFixed(0) : '–'} %</text>
        <text x={748} y={552} textAnchor="middle" fontSize={9}>{r ? r.iBat.toFixed(1) : '–'} A</text>
        <text x={748} y={566} textAnchor="middle" fontSize={9}>{d.battery.capacityWh} Wh · BMS</text>
        <title>BT1: 12.8 V LiFePO₄ with BMS (protection only, not control). SoC true vs ESP32 estimate shown.</title>
      </g>
      <rect x={640} y={492} width={22} height={16} rx={3} fill="var(--card)" stroke="var(--ink)" /><text x={651} y={503} textAnchor="middle" fontSize={8} fontWeight={700}>Sh3</text>

      {/* ---- LVD1 and load bus */}
      <Flow d="M532,170 H900" watts={loadServedSum} color="#15803d" />
      <Box x={585} y={148} w={80} h={44} title={lvdOpen ? 'LVD1 OPEN' : 'LVD1 closed'} lines={[`${d.battery.lvdOpenV}/${d.battery.lvdCloseV} V`]} tone={lvdOpen ? 'fault' : 'ok'} tip="LVD1: hardware low-voltage disconnect. Opens at 11.8 V (or the critical level), closes at 12.8 V." />
      <line x1={900} y1={110} x2={900} y2={590} stroke="var(--ink)" strokeWidth={5} />
      <rect x={702} y={176} width={22} height={16} rx={3} fill="var(--card)" stroke="var(--ink)" /><text x={713} y={187} textAnchor="middle" fontSize={8} fontWeight={700}>Sh4</text>
      <Sw x={745} y={170} id="S4" closed={iso.s4} label="Isolator S4 (optional 150 W inverter, off)" onClick={t('S4')} />
      <text x={761} y={198} textAnchor="middle" fontSize={8} className="muted">inverter (off)</text>

      {/* ---- ESP32 */}
      <Flow d="M532,335 H640" watts={r ? (r.served.L2 ?? 0) : 0} color="#15803d" />
      <Fuse x={545} y={335} id="F6" amps={d.fuses.F6} />
      <Box x={590} y={318} w={46} h={34} title="DC1" lines={['12→5 V']} tip="DC1: 12 V to 5 V buck. Tapped upstream of LVD1; ESP32 enters deep sleep below 11.5 V." />
      <g>
        <rect className={`box ${r?.faultActive && r?.k1 + r?.k2 + r?.k3 === 0 ? 'warn' : ''}`} x={640} y={290} width={180} height={110} rx={6} />
        <text x={730} y={307} textAnchor="middle" fontSize={11} fontWeight={700}>ESP32 + sensors (L2)</text>
        <text x={730} y={322} textAnchor="middle" fontSize={9}>6× INA226 · ADS1115 · DS18B20</text>
        <text x={730} y={335} textAnchor="middle" fontSize={9}>anemometer · RTC · OLED · SD</text>
        <text x={730} y={352} textAnchor="middle" fontSize={10}>tier {r?.tier ?? 0} · gen {['low', 'medium', 'high'][r?.genClass ?? 0]}</text>
        <text x={730} y={366} textAnchor="middle" fontSize={10}>mgmt: monitor + load control only</text>
        <text x={730} y={380} textAnchor="middle" fontSize={9} className="muted">outside all protection paths</text>
        <title>ESP32: monitoring and load management only. Not in any protection path.</title>
      </g>

      {/* relay control lines */}
      <path d="M820,370 H850 V660 H975 V350" fill="none" stroke="#7c3aed" strokeDasharray="4 4" strokeWidth={1.4} opacity={0.8} />
      <text x={860} y={652} fontSize={9} className="muted">ESP32 → K1–K3 coils</text>

      {/* ---- loads */}
      {Object.entries(LOAD_ROWS).map(([id, row]) => {
        const l = loadById.get(id);
        if (!l) return null;
        const st = r?.loadState[id] ?? 'idle';
        const served = r?.served[id] ?? 0;
        const tone = stateTone(st);
        const k = row.relay ? (row.relay === 'K1' ? r?.k1 : row.relay === 'K2' ? r?.k2 : r?.k3) : null;
        const fuse = l.fuse;
        return (
          <g key={id}>
            <Flow d={`M900,${row.y} H${row.relay ? 960 : 1020}`} watts={served} color="#15803d" />
            <Fuse x={915} y={row.y} id={fuse} amps={d.fuses[fuse] ?? 5} />
            {row.relay && (
              <g>
                <rect className="box" x={960} y={row.y - 11} width={30} height={22} rx={3} style={{ stroke: k ? '#15803d' : '#7c3aed' }} />
                <text x={975} y={row.y + 3} textAnchor="middle" fontSize={9} fontWeight={700}>{row.relay}</text>
                <title>{`${row.relay}: normally-open relay. ${k ? 'energised (load enabled)' : 'open (load dropped)'}`}</title>
              </g>
            )}
            {row.relay && <Flow d={`M990,${row.y} H1020`} watts={served} color="#15803d" />}
            <g className={onToggle ? 'clickable' : ''} onClick={onToggle ? () => onToggle(id) : undefined} role={onToggle ? 'button' : undefined} tabIndex={onToggle ? 0 : undefined}
               onKeyDown={(e) => { if (onToggle && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle(id); } }} aria-label={`${id} ${l.name}, ${st}${onToggle ? ', activate to cycle auto, off, on' : ''}`}>
              <rect className={`box ${tone}`} x={1020} y={row.y - 30} width={200} height={60} rx={6} />
              <text x={1120} y={row.y - 13} textAnchor="middle" fontSize={11} fontWeight={700}>{id} {l.name}</text>
              <text x={1120} y={row.y + 2} textAnchor="middle" fontSize={10}>{l.powerW} W · {l.cls} · tier {l.shedTier || '–'}</text>
              <text x={1120} y={row.y + 18} textAnchor="middle" fontSize={10} fontWeight={700}>{st.toUpperCase()}{served > 0 ? ` · ${W(served)}` : ''}</text>
              <title>{`${id} ${l.name}: ${st}. Click to cycle auto / force off / force on.`}</title>
            </g>
          </g>
        );
      })}
      <text x={1120} y={655} textAnchor="middle" fontSize={9} className="muted">F5–F9 branch fuses · F9 shared by L5 and L6</text>

      {/* alarms */}
      {r && (r.aTemp || r.aCurr || r.faultActive > 0) && (
        <g>
          <rect x={20} y={620} width={400} height={50} rx={6} fill="#fef3c7" stroke="#d97706" />
          <text x={30} y={640} fontSize={11} fontWeight={700} fill="#78350f" style={{ fill: '#78350f' }}>
            {r.faultActive > 0 ? `${r.faultActive} fault(s) active. ` : ''}{r.aTemp ? 'ALARM battery over-temperature. ' : ''}{r.aCurr ? 'ALARM charge current above recommended.' : ''}
          </text>
          <text x={30} y={658} fontSize={10} style={{ fill: '#78350f' }}>Hardware protection acts independently of the ESP32.</text>
        </g>
      )}
      {label && <text x={1220} y={20} textAnchor="end" fontSize={12} fontWeight={700}>{label}</text>}
    </svg>
  );
}
