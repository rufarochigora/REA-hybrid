# Phase 1 report: MNA solver, component interface, events, ledger

## Decisions applied (Phase 0 answers)
CC2 = direct + dump; S4 = separate inverter branch; WT1 keeps 100 W at 10.5 m/s (furling starts earlier); generic hardware defaults; site 19.5 °S / 1,400 m / 3 °C winter minimum; INA226 default = keep Sh5/Sh6 and add RD and DC1/ESP32 as extra assumed sensor points (not answered, default used).

## What changed
New folder `packages/sim-core/src/detailed/` (exported as `detailed` from `@hybrid/sim-core`; v1 `runSimulation` untouched and does not import it):
- `solver/lu.ts` dense LU, partial pivoting.
- `solver/system.ts` MNA matrix with stamps: conductance, transconductance, current source, voltage-source branch with series R. Residual evaluation.
- `solver/circuit.ts` Newton–Raphson (voltage-step limiting 3 V, abs/rel tolerance 1e-11/1e-10), `gmin` homotopy fallback (flag `gmin`, `nonconverged`), KCL residual and iteration count per step, **event location by bisection** (a fuse blowing mid-step is applied at its exact instant, the remainder is re-solved), operator `command()` at step boundaries, event log, per-component energy ledger and `closure()`.
- `components/`: `Component` interface (`stamp`, `advance`, `ledger`, `pending`, `commit`, `snapshot/restore`, `readings`), `Resistor`, `DcSource`, `Switch`, `Fuse` (I²t, cooling, intact/prearc/blown), `Diode`, `ConstantPowerLoad` (brown-out below vMin), `BatteryEcm` (4S pack, R0 + one RC pair, coulombic efficiency on charge only, OCV with exact energy integral).
- Tests: `test/solver.test.ts`, 14 tests.

## Results
| Check | Result |
|---|---|
| sim-core tests | 72 / 72 (58 v1 + 14 new), `tsc --noEmit` clean, build OK |
| KCL residual | < 1e-9 A in all tests; 2.7e-12 A max over a 24 h, 1 s run |
| Energy closure | per component and global < 1e-6 (7e-12 in the 24 h run); Tellegen sum of terminal energies = 0 |
| Fuse event time | within 0.2 % of the analytic I²t time, not on a step boundary |
| Newton | diode + R, constant-power load, brown-out collapse all converge; max 9 iterations |
| Speed (indicative only) | 24 h at fixed 1 s on a 3-node nonlinear circuit: 260 ms. Real circuit will be 10-20x larger; to be re-measured in Phase 5. |

## Assumptions introduced (all `assumed`, none measured)
- Pack OCV table (13 points, per cell) in `components/battery.ts`; replaced by 21-point T-dependent curve in Phase 2.
- R0 = 25 mΩ, R1 = 12 mΩ, τ1 = 20 s, coulombic efficiency 0.99, 20 Ah, 4S.
- Fuse: hold current 1.1·In, blows in 5 s at 2·In, cooling τ = 30 s, cold resistance 0.075 V / In (ISO 8820-like, to be verified).
- Contact resistance 1 mΩ; open-circuit leakage 1 nS; gmin 1 pS.

## Known limitations
- `gmin` biases high-impedance nodes by about V·R·gmin (7 nV on a 3 kΩ divider). Documented numerical floor.
- Battery SoC is not clamped: outside [0,1] it raises `socOutOfRange` (BMS cut-off comes in Phase 2). Closure is exact because nothing is clamped.
- The battery's RC polarisation loss and mean-OCV step convention are exact for constant current within a step; with strongly varying current inside a step, use a smaller dt.
- Only one RC pair, no temperature, no cell resolution yet.
- API tests cannot run in this sandbox (Prisma engine download blocked); run `npm test` locally.

## Run locally
```
npm install
npm run build -w packages/sim-core
npm test -w packages/sim-core
```

## Next: Phase 2 (PV single-diode + CC1 MPPT/charge state machine, cell-resolved battery + BMS, cables/fuses/shunts)
