# Phase 3 report: wind turbine WT1, PMSG, rectifier, CC2

Status: complete. sim-core 105/105 tests pass (58 v1 + 14 solver + 16 phase 2 + 17 phase 3); `tsc`, build and eslint clean. The v1 engine is untouched.

## What was added (`packages/sim-core/src/detailed`)
- `components/wind.ts`: rotor aerodynamics, PMSG, three-phase diode bridge and rotor dynamics (`Wt1Gen`), as one nonlinear DC current source on the CC2 input node.
- `components/rectifierMap.ts`: GENERATED table (do not edit). Source: `scripts/genRectifierMap.ts`, which runs `validation/bridgeSim.ts`.
- `components/cc2.ts`: `Relay` (K0, coil load, pull-in/drop-out, operate/release delays), `DumpLoad` (RD, PWM average model with thermal node), `Cc2Firmware` (PI shunt regulator, brake logic).
- `test/phase3.test.ts` (17 tests), `test/helpers/bridge.ts` (independent time-domain bridge used as the reference).

## Model summary
| Item | Model | Provenance |
|---|---|---|
| Cp(lambda) | analytic, Cpmax 0.38 at lambda 6.5, runaway at 11, stall term Cq0 = 0.1 | ASSUMED shape; Cpmax and lambda_opt chosen so that the mechanical power at 10.5 m/s is 100 W |
| Rotor | R 0.575 m, J 0.12 kg m2, rho 1.02 | R from repo, J ASSUMED |
| Friction | static 0.12 N m, Coulomb 0.04 N m, viscous 2e-4 | ASSUMED; start-up wind speed is an output |
| PMSG | 12 poles, Rs 0.15 ohm, Ls 1.5 mH, lambda_f 0.0485 Wb | Rs, Ls ASSUMED; lambda_f DERIVED from the cut-in requirement (rectified Voc - 2 Vf = 12.8 V at 3 m/s effective) |
| Iron loss | hysteresis 0.01 N m + eddy 5e-5 N m s/rad | ASSUMED |
| Rectifier | 3-phase bridge, Vf 0.5 V | tabulated from a time-domain simulation (see below) |
| Furl | sigmoid of wind speed, start 11 m/s, width 1, max 75 deg, 3 s lag | ASSUMED (user decision: start earlier, keep 100 W at 10.5 m/s) |
| CC2 | PI shunt on RD (1.5 ohm, 200 W), vSet 14.4 V, kp 0.1, ki 0.3, 0.1 s sample | RD and vSet from the brief; gains TUNED here |

Rotor integration: implicit midpoint, so the kinetic-energy change equals dt * omega_bar * T_net exactly and the energy ledger closes. A speed reversal raises a "stopped" event that is handled by bisection.

## Rectifier model: how it was validated
My first closed-form CCM/DCM blend was checked against a time-domain simulation of the bridge (27 diode states) and FAILED at high speed: up to 9.8 A error at 200 rad/s, 2.9 A at 50 rad/s and 13 V. It was replaced by a dimensionless table I* = f(r, V*), with r = R/(wE L) and V* = (Vdc+2Vf)/Epk, over r from 0.03 to 25. It is interpolated with a C1 bicubic scheme, so Newton sees a smooth characteristic. Phase copper loss uses the simulated waveform shape (kcu = 3 Irms^2 / Idc^2), not an assumed 2.
Check against an independent run of the reference (different grid, 20 to 150 rad/s, 12 to 40 V): worst error 0.013 A for I below 10 A, worst relative error 0.2 % for I above 1 A.
Caveat: the reference is the same set of circuit equations, so this proves the table, the interpolation and the scaling. It does not prove that the equations match a real generator (saturation, skin effect, real diode curves are not modelled).

## Emergent power curve (stiff 13 V / 0.06 ohm battery, 120 s per point)
| Wind (m/s) | rpm | TSR | Idc (A) | Electrical (W) | Mechanical (W) | Furl (deg) |
|---|---|---|---|---|---|---|
| 1.5 | 0 (stuck) | | 0 | 0 | | 0 |
| 2.0 | 249 | 7.5 | 0 | 0 | 1.5 | 0 |
| 2.5 | 275 | 6.6 | 0.11 | 1.4 | 3.1 | 0 |
| 3 | 280 | 5.6 | 0.26 | 3.4 | 5.3 | 0 |
| 5 | 295 | 3.6 | 1.23 | 16.0 | 19.6 | 0 |
| 8 | 333 | 2.5 | 4.11 | 54.4 | 66.2 | 4 |
| 10 | 360 | 2.3 | 6.16 | 82.3 | 103.0 | 20 |
| 10.5 | 357 | 2.3 | 5.93 | 79.1 | 98.7 | 28 |
| 12 | 316 | 2.8 | 2.85 | 37.5 | 45.0 | 55 |
| 14 | 290 | 3.9 | 0.90 | 11.8 | 14.7 | 71 |
| 16 | 289 | 4.1 | 0.81 | 10.5 | 13.3 | 74 |

- The turbine starts to spin between 1.5 and 2.0 m/s and starts to charge near 2.3 m/s. Both are outputs, not inputs.
- Peak electrical power is about 82 W at 10 m/s, not 100 W. The v1 curve gave 100 W at the turbine terminals; here 100 W is the MECHANICAL power at 10.5 m/s and the generator and rectifier take about 20 % (79 % overall). This was predicted for direct coupling to a 13 V battery and is a deliberate honesty change, not a bug.
- With the battery clamping the bus at 13 V the rotor runs at TSR 2.3 to 2.5, far from lambda_opt = 6.5. The turbine is badly matched to the battery in this topology, which is a property of the chosen lambda_f, not of the Cp curve. A real small turbine behaves the same way without a maximum-power-point stage.
- The furl onset I chose cuts power from 10 m/s upward, which is what makes 10.5 m/s calibrate to 100 W mechanical. Consequence: the turbine delivers less above rated wind than below it, and about 10 W at 16 m/s. Whether a real furling mechanism behaves like this is not known to me.
- Energy-ledger closure is 1e-10 to 1e-12 wherever the rotor moves. KCL residual is below 1e-10 A. Cost is 0.1 to 0.8 ms per step.

## Findings that differ from the brief or from expectation
1. **A shorted PMSG does not brake harder as speed rises.** The brief says it "brakes strongly only above a certain speed". The shorted-winding torque is Te = 1.5 p lambda_f^2 wE R / (R^2 + (wE Ls)^2). It PEAKS at wE = R/Ls and then FALLS as 1/wE. For this machine the peak is at about 12 rad/s (rotor), well below running speed, and the torque at 43 rad/s is about 30 % of the peak. The model uses the physics. Test: `shortCircuitTorque` peaks at R/Ls and decays above it.
2. **A shorted generator does not stop a rotor in wind.** At 8 m/s the aerodynamic stall torque (Cq0 = 0.1, ASSUMED) is about 2 N m, larger than the shorted-generator torque at low speed, so the rotor creeps at about 25 rpm. It stops (a discrete "stopped" event) only when the wind falls to where aerodynamic torque is below Coulomb friction (tested at 0.8 m/s). Real small turbines are known to creep with shorted windings, but the creep speed depends on the assumed Cq0.
3. **S2 open on a spinning turbine is hazardous and K0 cannot help.** K0 is downstream of S2, so the rotor runs open-circuit. Tested at 10 m/s: the rectified Voc exceeds 3 times the battery voltage and the rotor does not slow. This is documented in the audit and is now demonstrated by a test.
4. **Fail-safe has a start-up consequence.** K0 is normally closed and its coil is powered from the bus. With no battery and no prior bus power the coil never energises, so the turbine stays braked (tested). That is the desired fail-safe, but it means the dump-load-only mode needs the battery or another coil supply first.
5. **The first CC2 gains (kp 1.5, ki 1.0) were unstable.** The regulator went into a period-2 limit cycle (duty 0 and 1, bus 13 V and 19.8 V, RD peaking at 259 W, above its 200 W rating). The plant is algebraic (no bus capacitance modelled), with a loop gain of about 7 V per unit duty, so a 0.1 s sampled controller needs kp + ki*ts below about 0.28. Retuned to kp 0.1, ki 0.3: bus settles to 14.40 V in about 4 s with duty 0.54 (74 W in RD), no oscillation.

## CC2 dump regulation result
Case: 9 m/s wind, battery disconnected at t = 60 s (BMS high-voltage disconnect while charging at 5.4 A).
- The bus steps to 17.3 V in the first 0.1 s sample (the model has no bus capacitor, so this step is instantaneous). That is above the 16 V trip level but shorter than the 1 s delay, so the brake does not trip.
- The bus is back within 0.1 V of 14.4 V after about 3 s. Peak RD power is 84 W, below its 200 W rating. Ledger closure is below 1e-6.
- The real overshoot depends on the CC2 output capacitance and the BMS FET turn-off time, neither of which is modelled.

## Limitations
- Winding resistance is fixed (no temperature rise); AC cable resistance is fixed.
- The electrical transient (L/R about 10 ms) is quasi-static inside a step; the rectifier map is steady-state.
- No bus capacitance on the CC2 output (see above).
- No cogging ripple, tower shadow, turbulence spectrum or yaw dynamics. Furl is a static function of wind speed with a first-order lag.
- Air density is a parameter; it is not corrected for altitude automatically in this phase.
- Cp(lambda), J, Rs, Ls, friction and furl parameters are ASSUMED generic values and not measured on WT1. Do not quote them as measurements.

## Run
```
npm test -w packages/sim-core
npx tsx packages/sim-core/scripts/genRectifierMap.ts   # regenerates the rectifier table
```
