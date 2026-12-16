# Phase 6b: closing the four open items from Phase 6

Tests: sim-core 186/186 (was 177; 9 new in `test/phase6b.test.ts`). Web typecheck and production build pass; the Analysis page was driven in a browser (fast, protection and detailed runs, cancel; no console errors). API typecheck was not run here (Prisma engine download is blocked in this workspace); no API code was changed.

## 1. The detailed engine now reads the edited design

Before: load powers, fuse ratings, cable sizes, dump load, charger set-points, PV datasheet and cell resistance were constants inside `buildLoadPlant`, so editing them changed only the fast engine.

Now (`detailed/plant.ts`, new `detailed/design.ts`):
- **Fuses F1-F10** take `design.fuses`; each load's fuse comes from `LoadDef.fuse`, so loads naming the same fuse share it (F9: L5 + L6). Fault nodes and the coordination report follow.
- **Loads:** L1/L3 input power = P / 0.88; L2 (DC1 + ESP32) = P / 0.85; L6 resistor R = V_nom^2 / P; L4/L5 DC motors are sized (`sizeMotor`) so each draws exactly its rated power at the nominal bus voltage, with winding resistance scaling as 1/P (inrush and stall current scale with the rating).
- Also wired, because they were the same defect: PV and turbine cable length and section, dump resistor and rating, CC1 rated current / absorption / float, CC2 current limit and brake trip speed, PV datasheet points (model re-extracted), rotor diameter and cut-in speed, cell R0 (= internalR / 4), BMS discharge over-current, battery capacity.
- `DESIGN_MAP` classifies every numeric design path as honoured / runtime / stimulus / derived / v1-only, with the reason. A test checks that honoured paths change the built plant, that the others do not, and that no entry is missing or stale. 20 paths are v1-only or derived on purpose (for example wind rated power, cut-in "effective" speed, `cc2Eff`, `etaC`, `bmsOverV`: these are emergent or were flagged in the audit); they are not silently ignored, they are listed.

Consequences you should know about:
- **Default results moved slightly.** The old fan drew about 9.3 W and the pump about 27 W at 12.8 V against declared 12 W and 25 W. They now draw the declared figures.
- **One fault fixture changed.** `bms-cfet-open` used a full cell that sat 3 mV under the 3.65 V trip, so it passed or failed on 0.2 A of fan current. The weak cell is now an aged one (R0 x 2) and trips robustly. The expected response is unchanged.
- Rotor inertia scales as R^5 when the diameter is edited (geometric similarity, assumed).

## 2. CC1 loss when the battery limits its output

Cause: a numerical stabiliser (0.05 A per volt above Vref) was part of the converter's input current. When the output limits and Vin climbs toward Voc it drew real power, counted as converter loss. On a sunny day with a nearly full battery it was 22.6 Wh of 36.5 Wh reported CC1 loss (62 %).

Fix: the strength is 0.001 A/V (50 x smaller), its power is read back as `pStab_W`, its energy is reported as `summary.cc1StabiliserWh`, and it is excluded from `energyWh.cc1Loss`, CC1 efficiency and the KPI. Same scenario: 0.43 Wh of stabiliser, CC1 loss 14 Wh, no non-converged steps.

Tried and rejected: moving the stabiliser into the Jacobian only (zero spurious current, but Newton crept and left two non-converged steps near the point where the output limit and the PV maximum power coincide). Residual error: the PV node still carries the stabiliser current (about 3 % of CC1 loss, reported separately). Going to 0 also converged in the three scenarios tried, but Phase 5's low-light cases were designed around it, so I kept a small value.

## 3. Monte Carlo and tornado on the detailed engine

`detailed/uncertainty.ts` now has three evaluators; metrics are open-ended (`stats[...]`, `swing[...]`), and the old `lpsp`/`finalSoc` fields are kept.
- `fastEvaluate` (unchanged): hundreds of runs, blind to circuit parameters.
- `detailedEvaluate({days})`: LPSP, final SoC, min cell V, pack temperature, PV energy, cable + shunt loss, fuses blown, non-converged steps. Sees cable length, cell resistance, dump load, charger set-points, loads.
- `protectionEvaluate`: analytic coordination, milliseconds per call. Sees fuse ratings, fuse I2t calibration (x0.5 to x1.5) and lead lengths; metrics include clearing time at every node, F9 loading and F9 blow time with the pump stalled.

Cost: the detailed engine takes roughly 4-7 s per simulated day in Node, so a one-day tornado over 12 parameters is 25 runs, about two minutes. Monte Carlo with it should use tens of runs, not hundreds (`maxRuns` is configurable).

Honest limit: fuse and wiring parameters show up only in the protection metrics; they do not change LPSP or SoC unless a fuse actually blows, which in normal operation it does not. Load-side wiring (battery, bus, load-bus, branch, control leads) is still not part of the time-domain netlist; it enters only the coordination analysis.

## 4. Tornado chart on the Analysis page

New "Sensitivity (tornado)" card: engine selector (fast about 1 s, circuit-level, protection instant), metric selector, progress and cancel for the slow engine. It runs in a Web Worker (`lib/uncertainty.worker.ts`); the chart is `components/Tornado.tsx` (SVG, follows the light/dark theme). Parameter ranges are labelled assumed. It opens on the first metric that actually moves, because LPSP is 0 in the default scenario.

## Still open
- Phase 7 screen work (schematic, inspector, instrument modes, Component Lab, Live integration).
- The Analysis tornado uses the design and scenario currently in the store; it is not saved with a run.
- API typecheck and `npm test -w apps/api` were not run here.
