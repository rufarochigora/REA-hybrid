# 00 – Audit of the v1 simulator (Phase 0)

Status: **Phase 0 deliverable, awaiting answers to Section 4.** Nothing in `packages/sim-core` has been changed yet.

## 1. Baseline established

| Check | Result |
|---|---|
| `npm install` | OK with `--ignore-scripts` (the Prisma postinstall needs `binaries.prisma.sh`, which this sandbox cannot reach; on your machine plain `npm install` works) |
| `npm run build -w packages/sim-core` | OK |
| `npm test -w packages/sim-core` | **58 / 58 pass** |
| `npm test -w apps/api` | `unit.test.ts` 21 pass; `turso.test.ts` fails here only because `prisma generate` could not download its engine (`Cannot find module '.prisma/client/default'`). Environmental, not a code defect. API tests will be re-verified on your side / in CI. |
| Determinism | No `Math.random` anywhere in `sim-core/src`; all randomness goes through `prng.ts` streams. Good. |

### v1 regression numbers (seed 42, 1-min step, default design) — frozen as the `fast` baseline

| Preset | Days | PV Wh/day | Wind Wh/day | Demand Wh/day | LPSP | Final SoC | LVD events |
|---|---|---|---|---|---|---|---|
| clear | 1 | 436.0 | 598.5 | 225 | 0.0000 | 1.000 | 0 |
| cloudy | 7 | 270.2 | 291.5 | 345 | 0.0410 | 0.645 | 0 |
| windy | 7 | 400.9 | 639.6 | 225 | 0.0000 | 0.645 | 0 |
| calm | 7 | 400.9 | 104.1 | 225 | 0.0000 | 0.645 | 0 |
| stress | 5 | 358.9 | 396.0 | 345 | 0.0000 | 0.831 | 0 |
| fault | 3 | 365.0 | 355.9 | 225 | 0.0756 | 0.716 | 0 |

These become the golden values for the v1-vs-detailed comparison table (Section 11.5). A 1-day "clear" wind figure of ~25 W average at a 4 m/s mean site is one seeded draw, not a bug, but I will check it against `weibullEnergy` when the regression table is built.

## 2. What the current model does

`Simulation.step()` (engine.ts) is a one-step **power-balance dispatcher**:
generation (PV formula + WT1 curve × `cc2Eff`) → manager tier from *estimated* SoC → loads served in priority order if watts are available → battery discharge capped by SoC floor and `maxContA` → surplus charges the battery (hard taper above 95 % SoC) → remainder to dump (wind only) or curtailment → SoC update → coulomb-counter estimator with offset and 10-min re-sync → LVD flag for next step. Energy conservation is exact and tested. Step is fixed (default 60 s in the CLI, 1 min live).

## 3. Fidelity gaps

Your Section 3 list is confirmed line by line against the code. Items I verified and extra findings:

### 3.1 Confirmed from your list
- **No bus-voltage solution.** `vBat` is `ocv ± i·R`; the bus *is* the battery. KCL is never solved. (engine.ts, charging/discharge block)
- **PV** is `Pstc·G/1000·(1−0.004(Tc−25))·0.97·0.96·0.98` with `Tc = Ta + 0.03G`. The 0.97·0.96·0.98 constants are hidden derates. Note `design.efficiency.{controller,wiring,mismatch}` are used **only** by `checks.ts` sizing, not by the engine, so the engine and the sizing page use different loss assumptions.
- **CC1** does not exist; the 0.95 SoC absorption switch and `10·(1−soc)/0.05` taper are heuristics. In absorption the code sets `vTerm = absorbV` regardless of OCV and current, so battery voltage jumps discontinuously.
- **Wind**: `power(v,ρ) × cc2Eff`. The WT1 curve is `Prated·(v³−vci³)/(vr³−vci³)·(ρ/1.02)` clipped, with a hard step to rated; no rotor, generator, rectifier or regulation.
- **Battery double counting is real**: `soc += etaC·iChg·dt/capAh` **and** `vTerm = ocv + iChg·R`, so charge loss is counted as 3 % coulombic *and* I²R. Same for discharge (`/etaD` plus I²R). Also `etaC = etaD = 0.97` are described as "efficiency" but applied as coulombic.
- **Loads** are constant power. L6 resistive bank is therefore wrong by construction (should go as V²/R).
- **Fuses/cables/shunts** exist only in `checks.ts` and in `Schematic.tsx` labels; the engine never blows a fuse (`StepRecord` has no fuse fields).
- **LVD "starved"** heuristic: `unserved && soc ≤ floor + 0.02`.
- **Weather**: hourly values linearly interpolated; irradiance = clear-sky × per-day Beta factor × hourly ±10 % uniform noise. No intra-hour structure.
- **Telemetry**: INA226 quantisation is applied only in the CSV/log export, after the fact. The manager does not use it.

### 3.2 Additional findings (not on your list)
1. **Manager uses ideal signals.** `EnergyManager.update` takes `socEst` and `vBat` (true voltage). Its critical-SoC trigger uses true `vBat`, bypassing the measurement chain.
2. **The "estimator" has no OCV correction**, only coulomb counting + full-charge re-sync. The Section 5.8 OCV-rest correction is new work. The sensor-offset fault feeds the estimator directly as amps.
3. **`bmsOverV` is a field with min 14.6 V in `DESIGN_FIELDS`** (so 14.6 is the lowest allowed) and default 15.6 V. It is never used by the engine. (Topology item 3 below.)
4. **Validation only covers `fuses.F1–F4`** (`DESIGN_FIELDS`), although `design.fuses` holds F1–F9. F5–F9 values are unvalidated and unused by the engine.
5. **Battery temperature** is `Ta + 2 + 0.2|I|` (+25 °C fault). No thermal state.
6. **Rotor speed** is `λopt·v/R` always; `rotorRpm` is zero only when braked. At cut-in the rotor spins at the optimum TSR, which no real direct-coupled turbine does.
7. **WT1 overall conversion is Cp ≈ 0.163** (`ARCHETYPES.wt1.cpMax`, and `checks.ts` reports 100 W / 613 W at 10.5 m/s). Your Section 5.3 asks for Cp,max 0.35–0.40 *before* generator and rectifier losses. Those two statements are in tension: with Cp = 0.38, η_gen·η_rect ≈ 0.80 the same rotor would deliver ≈ 190 W at 10.5 m/s, not 100 W. See question Q6.
8. **`turbinePhaseA = 7.8 A`** is a constant used for the cable-loss check, not derived from power.
9. **Telemetry already defines six INA226 channels** (`0x40–0x45`: Sh1 PV out 10 mΩ, Sh2 wind out 5 mΩ, Sh3 battery 2 mΩ, Sh4 load 5 mΩ, **Sh5 PV panel side**, **Sh6 reference cell irradiance proxy**). Your brief says "two more channels beyond Sh1–Sh4, default RD dump and DC1/ESP32". The code's Sh5/Sh6 differ. I will keep the code's existing meaning as default (see Q4) unless you say otherwise.
10. **Step coupling in Live mode**: `live.ts` runs the engine at `stepMin = 1` and advances up to 240 steps per animation frame on the UI thread. That cannot carry a 1 s detailed solver; Phase 5 Web Worker is mandatory, not optional.
11. **Flow animation** in `Schematic.tsx` is driven by watts (`Flow` takes `watts`, stroke ∝ √W), not signed amps, and has a single positive path. Direction cannot reverse and there is no negative rail.
12. **Shared `Series` type** is `Record<string, number[]>` of every numeric `StepRecord` key at one step per row. Seven days at 1 s is 604 800 rows × ~100 keys: unacceptable for Turso/Blob, so the output must be decimated (mean/min/max) as your Section 4.1 says. The saved-run format therefore needs a version flag.
13. **Saved scenarios**: `SimParams = { design, scenario }` has no schema version. Migration plan in Section 6.

## 4. Topology items (Section 2.3) — findings and defaults

| # | Finding | Recommendation / default if you do not answer |
|---|---|---|
| 1 | **S4 conflict confirmed.** Schematic line 162 draws S4 in the load path; the engine ignores `controls.s4` entirely and `ARCHITECTURE.md` item 6 says S4 is the optional inverter, not simulated. As drawn (series) opening S4 would kill every DC load, which cannot be the intent. | Separate inverter branch on the post-LVD bus (BB1 → LVD1 → Sh4 → load bus; inverter fuse + S4 + inverter hang off it). Fully simulated per 5.9. Redraw the schematic accordingly. |
| 2 | **S2 ahead of K0/CC2** confirmed: opening S2 unloads the turbine and also isolates it from CC2's rectifier, dump and K0 (K0 sits inside CC2). Open-circuit rectified voltage rises with speed. | Model it, show hazard warning, add `brake-before-isolate` interlock recommendation, library fault "S2 opened on spinning rotor". Also note: with S2 open the K0 brake contacts are *downstream* of the isolator, so K0 cannot brake the turbine. Recommend SW-B/K0 shorting on the turbine side of S2. |
| 3 | **BMS 15.6 V** = 3.9 V/cell: above LiFePO₄ absolute limit (3.65 V/cell → 14.6 V). | Default `bmsOverV` becomes 14.6 V (4 × 3.65) with a per-cell trip at 3.65 V; `DESIGN_FIELDS` min/max changed to 13.6–14.8; migration rewrites saved values of 15.6 → 14.6 and records the change. CC1 absorb 14.2 V (3.55 V/cell) leaves 0.4 V headroom. |
| 4 | **F9 shared** by L5 (25 W ≈ 2.0 A) and L6 (20 W ≈ 1.6 A): 3.6 A on a 5 A fuse; a fault on either branch is cleared by F9 and drops the other. | Quantified in the coordination report (Phase 6). Recommendation: separate 3 A / 2 A fuses. |
| 5 | **No SPD / earthing** on PV or wind lines. | Optional SPD (varistor/TVS) and frame-bond components, off by default, on in surge scenarios. |
| 6 | **Common negative** hidden by the single-line drawing. Cable params cover only PV and turbine; both rails need explicit R. | Draw BB1 and BB2; add negative-rail cable segment parameters (assumed, flagged). |

Additional topology questions found:
- **7. CC2 K0 downstream of S2** (see item 2).
- **8. F6 (3 A) feeds DC1 upstream of LVD1 but downstream of F4/S3.** If S3 opens (or F4 blows) the manager loses power with the battery isolated; CC1/CC2 then see no battery either (see overshoot hazards). This is an intended design property to demonstrate, not a bug.
- **9. Load priority numbers** in `DEFAULT_LOADS` (L2 = 0 upstream of LVD, L1 = 1, …) have no schematic counterpart; L2 is the ESP32 branch but the brief calls the load bus L1/L3/L4/L5/L6. Preserved as is.

## 5. Architecture decisions recorded (ADRs to be written in `docs/upgrade/adr/`)

| ADR | Decision | Reason |
|---|---|---|
| 001 | `fast` engine = current `engine.ts` untouched, exported as `runSimulation` | regression baseline, quick sweeps, feature flag until Phase 7 |
| 002 | `detailed` engine lives in new folders (`components/`, `solver/`, `firmware/`, `weather2/`) and is exported behind `runDetailed()` | keep repo shippable |
| 003 | MNA + Newton–Raphson, dense LU, `gmin` stepping | node count < 40 |
| 004 | Multi-rate: electrical quasi-static at dt; mechanical/thermal/RC integrated with exponential (exact for linear RC) or RK4 | stability at 1 s with J small |
| 005 | AC machine in an average-value (dq / rectified) model, three phase waveforms *reconstructed* for the scope view, flagged as reconstructed | 1 s step cannot resolve electrical cycles |
| 006 | Parameter schema `{value, unit, source, uncertainty?, reference?}` with `schemaVersion` on `DesignParams`; v1 numbers load via `migrateParams()` | saved Turso scenarios must still open |
| 007 | Decimated output (mean/min/max per output interval) + event log; saved-run format `runFormat: 2` | Turso/Blob limits |

## 6. Parameter provenance schema and migration plan (design only)

```ts
type Source = 'datasheet' | 'measured' | 'derived' | 'assumed';
interface Param<T = number> { value: T; unit: string; source: Source; uncertaintyPct?: number; reference?: string }
interface DesignParamsV2 { schemaVersion: 2; /* v1 fields wrapped in Param or in a `provenance` sidecar */ }
```

Migration `migrateParams(any): DesignParamsV2`:
1. If `schemaVersion` missing → v1. Keep v1 numbers verbatim, attach provenance from a static map (e.g. `pv.vmp` → `datasheet`, `battery.internalR` → `assumed` ±30 %, `wind.cutIn` → `assumed` and later becomes an output).
2. New v2 fields filled from defaults flagged `assumed`.
3. `bmsOverV: 15.6 → 14.6` with a migration note stored in the run header.
4. Saved runs of v1 are re-runnable with `fast`; their stored series are untouched. API `runs` table needs a `runFormat` column (additive SQL in `prisma/sql/init.sql`, `ALTER TABLE ... ADD COLUMN`, default 1).
To keep the sidecar approach cheap for the API, I propose a **`provenance` sidecar object keyed by dotted path** rather than rewriting every leaf into `{value,…}`, so existing Zod schemas, `DESIGN_FIELDS`, `getPath/setPath` and the Design Parameters page keep working. Say if you prefer full leaf wrapping.

## 7. Risks I see now

1. **1 s × 7 days performance**: 604 800 steps, each an MNA solve (≤ 40 nodes, several Newton iterations, dense LU), is heavy for the < 10 s target if run at a fixed 1 s. Adaptive stepping is essential. I have not measured anything yet; it will be benchmarked in Phase 1 and reported, not asserted.
2. **Vercel function limit**: server re-run of 7-day detailed scenarios may exceed the function timeout; I will measure and, if needed, propose storing client-computed decimated results with a server-side deterministic spot-check instead of a full re-run.
3. **Prisma engine download blocked in this sandbox**: I can run sim-core tests and builds, but not API integration tests. Phases that touch the API (migration, runFormat) will be tested with SQLite mocks only if needed and flagged.
4. **Schematic screenshot not received.** The attachments contain the brief and the zip only. The netlist in Section 2 and the current `Schematic.tsx` are enough for Phase 0–6; I need the screenshot (or confirmation that `Schematic.tsx` is current) before Phase 7.

## 8. Blocking questions (≤ 5 plus one added). Defaults apply if unanswered.

See the chat message. Summary:
1. CC2 topology: direct + dump (default) or boost-MPPT.
2. S4: separate inverter branch (default) or in series.
3. Real hardware data available? (default: generic).
4. Extra INA226 channels: keep code's Sh5 (PV panel side) / Sh6 (reference cell) or switch to RD and DC1/ESP32 (default: keep the code's existing channels and add RD / DC1 as virtual extra sensor points flagged assumed).
5. Site/season defaults (default: 19.5 °S, 1 400 m, winter minimum 3 °C).
6. **WT1 rating vs Cp (added)**: keep "100 W at 10.5 m/s" as the calibration target (default; furling begins before 10.5 m/s) or keep Cp,max 0.35–0.40 and let rated power emerge at ≈ 190 W.
