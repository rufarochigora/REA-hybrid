# Phase 6: fault library, protection coordination, Monte Carlo / sensitivity

177 of 177 sim-core tests (129 earlier + 48 new), sim-core build and typecheck, web typecheck and eslint clean. API tests not run.

## Read first: earlier results that were wrong
1. **PV energy from the detailed engine was overstated (Phase 5 and before).** CC1 readings were recomputed after the firmware had moved its voltage reference. Default design, 1 day: `pvDelivered` was 251.4 Wh, is 105.8 Wh; `harvestedCc1_Wh` was 242, is 114. The second counter also used battery current instead of CC1 output. Loads, battery, wind and dump totals are unchanged, so the circuit solution was right and the reporting was not. The Phase 5 adaptive-vs-fixed PV accuracy figures used the faulty channel and should be re-measured.
2. **The battery could deliver charge it did not hold** (SoC reached -1.17), so the BMS under-voltage cut-off never acted. Cell voltage now collapses below 0 % SoC (40 V per unit SoC, assumed).
3. **True MPP ignored soiling.**

## Engineering findings
- **Fuse selectivity depends on wiring resistance.** With none, the BMS (300 us, assumed) trips before every fuse on a bolted fault. With assumed wiring, branch fuses F5-F9 and F6 clear first. F4 never clears before the BMS in either case. Measure the real branch resistances.
- **F9 shared by L5 and L6:** 70 % loaded in normal use; a stalled pump blows it in about 1 s and takes L6 with it.
- **Hazards nothing in the modelled design removes:** S2 opened on a spinning turbine; CC1 high-side short (loads see about 20 V after the BMS opens); 0.1 ohm joint; positive-rail leak through 2 ohm (noticed by the manager, not cleared); surge without SPD.
- **Partial shading:** P&O harvested 46 % of the true maximum in the 80 % single-substring case (one operating point tested).

A passing test means the described response was reproduced. It does not mean the design is safe: read the outcome column.

## Added
- `detailed/faults.ts` (reversible fault injection), `faultLibrary.ts` (37 cases), `surge.ts`, `coordination.ts`, `kpi.ts` (LPSP, stress, mode hours, MPPT and converter efficiency, balancing, round trip), `uncertainty.ts` (seeded Monte Carlo, max 500 runs, and tornado).
- `DetailedRun` now applies `scenario.faults`. BMS gained `scDelay_s`.
- `test/phase6.test.ts`, `scripts/phase6report.ts`.

## Assumptions introduced (all `assumed`)
BMS short-circuit delay 300 us; wiring lengths and sections in `ASSUMED_WIRING`; fault resistances (short 5 mOhm, ground 2 ohm, joint 0.1 ohm, shorted MOSFET 50 mOhm); surge 2 kV behind 2 ohm, SPD clamp 40 V / 2 kA / 20 J, port withstand 60 V; uncertainty half-widths in `UNCERTAIN_PARAMS`.

## Known limitations
- **The detailed plant hard-codes load ratings and fuse ratings.** Editing them in `DesignParams` does not change the detailed engine or the coordination report. This should be fixed before Phase 7 connects the UI.
- **CC1 loss and efficiency are overstated when the output is limited:** a 0.05 A/V stabilising term (Phase 5) counts several watts as loss when Vin rises far above its reference. Affects `cc1Loss` and `cc1Eff`.
- The default-day MPPT tracking figure (85 %) has not been reconciled with the > 97 % Phase 2 test at constant irradiance.
- Monte Carlo and tornado use the fast v1 engine by default, which is blind to circuit-level parameters. In the default 7-day stress case LPSP is zero at base, so the LPSP tornado is flat; use final SoC or a harsher scenario.
- Fuse I2t is calibrated only at 2 x rating. Short-circuit extrapolation is unverified against blade-fuse datasheets.
- The surge check is a lumped estimate, not a circuit transient. Negative-rail ground faults and blade icing are not modelled. Switching transients need capacitance that the netlist lacks.
- The tornado chart and fault panel in the web app are not built (Phase 7). The web app still runs the v1 engine.

## Run
```
npm install && npm test -w packages/sim-core
npx tsx packages/sim-core/scripts/phase6report.ts    # regenerates the tables below
```

## Fault library

| Case | Outcome | Test | Observed |
|---|---|---|---|
| Bolted short circuit at BT1-terminal | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 384 A; cleared by BMS: BMS |
| Bolted short circuit at F4-load-side | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 358 A; cleared by BMS: BMS |
| Bolted short circuit at BB1 | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 327 A; cleared by BMS: BMS |
| Bolted short circuit at load-bus | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 268 A; cleared by BMS: BMS |
| Bolted short circuit at L1 | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 205 A; cleared by BMS: BMS |
| Bolted short circuit at L3 | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 205 A; cleared by BMS: BMS |
| Bolted short circuit at L4 | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 179 A; cleared by BMS: BMS |
| Bolted short circuit at F9-L5-L6 | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 205 A; cleared by BMS: BMS |
| Bolted short circuit at control | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 202 A; cleared by BMS: BMS |
| Short circuit across the CC1 PV input | degraded-safe | pass | fault current below 7 A: 5.43; F1 intact: intact; battery does not feed it: -1.18 |
| Short circuit on the wind-controller DC node | protected | pass | battery current interrupted within 100 ms: 0.4 ms, peak 260 A; cleared by BMS: BMS |
| Battery isolator S3 opened while CC1 is charging | degraded-safe | pass | bus stays <= 14.6 V: 14.06; loads still powered: 14.06 |
| Battery isolator S3 opened with the turbine charging | degraded-safe | pass | bus stays <= 16.5 V: 15.03 |
| S2 opened on a spinning turbine (overspeed) | hazard | pass | rotor speeds up: x4.51; open-circuit voltage > 2 x 13 V: 78.94; SW-B still brakes it: x0.02 |
| BMS charge MOSFET opens under charge (weak cell reaches over-voltage) | protected | pass | BMS over-voltage trip: ov; charge stopped: 0.00; bus <= 16 V: 14.06 |
| Battery connected with reversed polarity | protected | pass | interrupted within 10 ms: 0.4 ms |
| High-resistance joint (0.1 ohm) at the battery isolator | hazard | pass | joint dissipates > 1 W: 2.55; no fuse or BMS action: none; bus sags >= 0.2 V: 0.59 |
| Positive rail to bonded frame through 2 ohm | hazard | pass | no fuse blows: none; manager flags a sensor/current-balance fault: true |
| Partial shading of one PV substring (80 %) | degraded-safe | pass | two local maxima: 2.00; input power falls by > 20 %: 82.96 -> 18.07 W; tracking ratio reported: 0.46 |
| Soiling ramp from clean to 30 % loss | degraded-safe | pass | monotonic: 86.98 > 77.63 > 68.46 > 59.43; about proportional at 0.7: 0.68 |
| CC1 high-side MOSFET shorted (PV tied to the bus) | hazard | pass | BMS trips on over-voltage: tripped; bus exceeds 15 V on the loads: 20.37 |
| CC1 dead | degraded-safe | pass | no PV input current: -0.00; battery discharging: -2.97 |
| MPPT lost (reference stuck near Voc) | degraded-safe | pass | tracking ratio < 0.8: 0.04 |
| CC2 dump stuck on | degraded-safe | pass | dump power 80-200 W: 104; battery drains: -11.10; F3 intact: checked |
| CC2 regulator dead with a nearly full battery | protected | pass | BMS over-voltage trip: tripped |
| Sh3 INA226 offset of +3 A | protected | pass | sensor fault flagged: true; SoC estimate frozen: 0.00 |
| ESP32 firmware lock-up | protected | pass | watchdog reset: log; rebooted: true |
| K1 (fan) contact welded | degraded-safe | pass | shed tier >= 2 is active: 2.00; fan still draws current: 0.72; not detected: no flag |
| K1 (fan) contact stuck open | degraded-safe | pass | no fan current: 0.00 |
| LVD1 stuck closed with an empty battery | protected | pass | BMS under-voltage trip: uv |
| Battery at 70 degC | protected | pass | C-FET open: false; D-FET open: false |
| Charging at -5 degC | protected | pass | no charge current: 0.00; discharge allowed: 11.99 |
| Bearing friction x4 (wear or icing drag) | degraded-safe | pass | delivered power falls by > 5 %: 38.84 -> 34.80 W |
| Lightning surge on the PV line without SPD | hazard | pass | port damaged: 2000 |
| Lightning surge on the PV line with SPD | protected | pass | port survives: 40.00; SPD within rating: 980 A, 0.68 J |
| Lightning surge on the wind line without SPD | hazard | pass | port damaged: 2000 |
| Lightning surge on the wind line with SPD | protected | pass | port survives: 40.00; SPD within rating: 980 A, 0.68 J |

## Protection coordination (bolted fault, pack at 80 % SoC)

| Fault node | Wiring | R (ohm) | I (A) | Should clear | Clears first | Time | Selective |
|---|---|---|---|---|---|---|---|
| BT1-terminal | none | 0.034 | 392 | BMS | BMS | 0.3 ms | yes |
| F4-load-side | none | 0.036 | 365 | F4 | BMS | 0.3 ms | NO |
| BB1 | none | 0.040 | 333 | F4 | BMS | 0.3 ms | NO |
| load-bus | none | 0.049 | 272 | F4 | BMS | 0.3 ms | NO |
| control | none | 0.065 | 205 | F6 | BMS | 0.3 ms | NO (yes if fuse I2t is 10x lower) |
| L1 | none | 0.064 | 208 | F5 | BMS | 0.3 ms | NO |
| L3 | none | 0.064 | 208 | F7 | BMS | 0.3 ms | NO |
| L4 | none | 0.074 | 180 | F8 | BMS | 0.3 ms | NO |
| F9-L5-L6 | none | 0.064 | 208 | F9 | BMS | 0.3 ms | NO |
| BT1-terminal | assumed | 0.034 | 392 | BMS | BMS | 0.3 ms | yes |
| F4-load-side | assumed | 0.039 | 338 | F4 | BMS | 0.3 ms | NO |
| BB1 | assumed | 0.046 | 291 | F4 | BMS | 0.3 ms | NO |
| load-bus | assumed | 0.063 | 210 | F4 | BMS | 0.3 ms | NO |
| control | assumed | 0.117 | 114 | F6 | F6 | 9.6 ms | yes |
| L1 | assumed | 0.147 | 91 | F5 | F5 | 43 ms | yes |
| L3 | assumed | 0.147 | 91 | F7 | F7 | 43 ms | yes |
| L4 | assumed | 0.157 | 85 | F8 | F8 | 17 ms | yes |
| F9-L5-L6 | assumed | 0.147 | 91 | F9 | F9 | 43 ms | yes |

F9: {"normal_A":3.515625,"loadingPct":70.3125,"stall_A":19.84821428571429,"stallBlow_s":0.958890447809677,"collateral":"L6"}


## Monte Carlo (7 d, stress profile, fast engine, 200 runs) 20952 ms
 {"lpsp":{"mean":0.000967507274268962,"p5":0,"p50":0,"p95":0.007222116587084123,"min":0,"max":0.025330479263855305},"finalSoc":{"mean":0.641516580952904,"p5":0.5941136817042746,"p50":0.6433111018225328,"p95":0.6825025939161602,"min":0.5665570472961102,"max":0.6977563132920798}}

## Tornado

base {"lpsp":0,"finalSoc":0.6452225879079254} 

| Parameter | LPSP low / high | Final SoC low / high |
|---|---|---|
| Battery capacity | 0.00 % / 0.00 % | 60.6 % / 67.8 % |
| L1 LED power | 0.00 % / 0.00 % | 67.3 % / 61.7 % |
| Discharge efficiency | 0.00 % / 0.00 % | 63.8 % / 65.2 % |
| L3 USB power | 0.00 % / 0.00 % | 64.9 % / 64.1 % |
| Battery resistance | 0.00 % / 0.00 % | 64.6 % / 64.5 % |
| Peak sun hours | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| Mean wind speed | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| Weibull shape k | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| Charge efficiency | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| PV module rating | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| L4 fan power | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| L5 pump power | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| L6 test bank power | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
| Wind controller efficiency | 0.00 % / 0.00 % | 64.5 % / 64.5 % |
