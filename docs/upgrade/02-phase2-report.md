# Phase 2 report: PV single-diode, CC1 MPPT + charge state machine, cell-resolved battery + BMS, cables/shunts

## What changed
New in `packages/sim-core/src/detailed/components/`:
- `pv.ts`: single-diode five-parameter PV module (De Soto form), two 18-cell substrings each with a bypass diode, per-substring shading, soiling factor, NOCT cell temperature with first-order lag (τ = 240 s), parameter extraction from datasheet points (`extractPvParams`), true MPP by scan + golden section (`pvMpp`, reports local maxima).
- `cc1.ts`: CC1 buck MPPT, average-value model with an explicit loss budget (conduction, switching, diode/dead-time, fixed/gate), UVLO, output current limit, constant-voltage limit, heatsink thermal node with derating, reverse-current blocking. `Cc1Firmware`: discrete-time P&O (or incremental conductance), start-up Voc measurement, `off → startup → bulk → absorb → float` state machine with tail-current/timer termination, night shutdown, low-temperature inhibit.
- `pack.ts`: 4S cell-resolved LiFePO₄ pack (21-point OCV, per-cell capacity/R0/SoC spread from a seeded stream, two RC pairs, Arrhenius R0(T), coulombic efficiency on charge only, passive balancing bleed, pack thermal node), `BmsFets` (charge/discharge MOSFET pair, switch ∥ body diode) and `Bms` (cell OV/UV, charge/discharge over-current, short-circuit trip, over/under-temperature with charge inhibit below 0 °C, top balancing, FET commands logged as topology events).
- `cable.ts`: two-conductor cable (both rails), R = ρ20(1+0.00393(T−20))L/S per conductor, thermal node, ampacity %; `Shunt` with real burden resistance (75 mV at rated current).
- Solver: **backtracking line search on the true nonlinear residual**, early acceptance when the KCL residual is below 1e-10 A, mean-OCV evaluated at the interval midpoint for tiny steps (removes a 2e-6 cancellation error).

## Results (all from the test run, 88/88 pass, lint and typecheck clean)
| Check | Result |
|---|---|
| PV at STC | Isc 6.0000 A, Voc 22.500 V, Vmp 18.500 V, Imp 5.400 A, Pmax 99.90 W (exact, limit was 0.5 %) |
| Extracted parameters | n = 0.981, Rs = 0.229 Ω, Rsh = 55.2 Ω, Iph = 6.025 A, I0 = 9.6e-11 A |
| Pmax temperature coefficient | −0.395 %/K vs declared −0.40 %/K (1.3 %, limit 5 %) |
| Partial shading | bypass diode conducts on the shaded substring; 2 local maxima; global MPP 40–60 W |
| CC1 efficiency | 96.3 % at 7.3 A output, 93.0 % at 1.5 A (10 % of rated), emergent from the loss budget |
| Charge sequence (PV + CC1 + F1/F2/cable/Sh1 + pack + BMS) | `startup → bulk → absorb → float`; absorb ended by tail current < 1.2 A (not forced); absorption voltage 14.0–14.3 V |
| MPPT tracking efficiency (constant 1000 W/m², bulk) | > 97 % (asserted) |
| Night | converter stays off, battery current < 20 mA, PV node < 0.5 V (no reverse current) |
| Battery disconnected under charge | bus regulated below 15 V, solver converges, no divergence |
| BMS | cell OV opens the charge FET, charging stops; below 0 °C the charge FET is inhibited |
| Energy closure | < 1e-6 relative for pack, cable, and the full plant; KCL residual < 1e-9 A |
| Speed (plant, 1 s step) | 0.52 ms/step ⇒ about 45 s for 24 h at fixed 1 s. **This misses the Phase 5 target (< 2 s)**; plan: adaptive stepping, PV inversion caching, analytic converter Jacobian |

## Corrections found on the way
- Default datasheet αVoc changed from −0.32 to −0.34 %/K: with −0.32 the module's emergent γPmax is −0.369 %/K (7.8 % off the declared −0.40). The pair (−0.34, −0.40) is self-consistent. Both remain `assumed` until you give a datasheet.
- Newton failed on the converter for two real reasons (flat start region; input demand blowing up the loss estimate). Both fixed in the model, not by loosening tolerances.

## Assumptions introduced (all `assumed`)
PV: 36 cells as 2×18, NOCT 45 °C, τ 240 s, bypass Vf 0.45 V, αIsc +0.05 %/K, Eg 1.121 eV. CC1: Rcond 25 mΩ, ksw 0.004, 0.1 W/A diode loss, 1.2 W fixed, UVLO 8 V, 60 S input gain, heatsink 8 K/W, derate 70–90 °C, P&O step 0.15 V / 1 s, tail current 1 A, absorb timer 2 h. Pack per cell: 20 Ah ±2 %, R0 6.25 mΩ ±5 %, R1 3 mΩ/20 s, R2 5 mΩ/300 s, SoC spread 1.5 %, η_c 0.99, R0 Arrhenius B = 2000 K, pack heat capacity 2500 J/K, 3 K/W, bleed 60 mA above 3.45 V. BMS: OV 3.65/3.55 V, UV 2.5/2.8 V, charge OC 25 A, discharge OC 40 A, short-circuit 150 A, charge window 0–55 °C, FET Rds_on 2 mΩ. Cable: 0.0172 Ω·mm²/m, assumed thermal mass and resistance per metre.

## Known limitations (honest list)
1. **No diffusion or hysteresis in the cell model.** To obtain a tail-current taper at 14.2 V the top of the OCV curve is steep (3.54 V at 99 %), so after absorption the pack rests near 14.05 V instead of the ~13.6 V a real LiFePO₄ pack relaxes to, and float regulation at 13.5 V is not exercised. Fix planned with a slow diffusion element + hysteresis (Phase 6 refinement). Reported in the test as a comment.
2. Ageing / SoH not implemented (throughput Ah is reported).
3. Capacity vs temperature is reported (`capacityFactor`) but not applied to SoC.
4. BMS short-circuit trip is evaluated per electrical step (sub-ms physics sits inside one step); FET commands apply at the next step boundary.
5. CC1 output capacitor dynamics (load-dump overshoot) not modelled; the CV limit regulates instead. Dynamic overshoot belongs to the fault library (Phase 6).
6. Incremental conductance, heatsink derating, input over-voltage trip are implemented but **not yet covered by tests**.
7. Angle-of-incidence, spectral and wind-cooling PV terms are not implemented.
8. Only F1, F2, Sh1 and the PV cable are wired in the integration test; the full netlist is assembled in Phase 4.
9. API tests still cannot run in this sandbox (Prisma engine download blocked).

## Run locally
```
npm install
npm run build -w packages/sim-core
npm test -w packages/sim-core
```
