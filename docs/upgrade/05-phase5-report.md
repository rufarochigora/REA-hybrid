# Phase 5: stimulus, adaptive stepping, run driver, Web Worker. Performance targets NOT met.

129/129 sim-core tests (117 old + 12 new), typecheck, build, eslint clean. Web and API untouched and not re-tested.

## Result against the Section 7 targets
| Case (this sandbox, Node 22, default design) | Steps | Wall | Target |
|---|---|---|---|
| 24 h, PV only | 13,397 | 4.7 s | < 2 s: **missed** |
| 24 h, wind only | 46,941 | 3.5 s | < 2 s: **missed** |
| 24 h, PV + wind (default) | 50,265 | 9.2 s | < 2 s: **missed** |
| 7 d, PV + wind | 257,529 | 43.6 s | < 10 s: **missed** |
| Reference: same 24 h, fixed 1 s | 86,400 | about 12-17 s | |
Cost per step fell from 1.83 ms (Phase 4c) to 0.07-0.35 ms; adaptive stepping gives a further 1.7-6x in steps. What bounds the rest: with the turbine turning, 1 s turbulence forces steps of about 1.7 s (limiter `wind-change`); with CC1 tracking, P&O is held at <= 2 s. Ways to go further, not done: relax the wind rule (dV 2.5 m/s: 20 % fewer steps, wind energy error 0.7 % -> 2.3 %), sparse LU (LU is 12 % of the time), a reduced PV+CC1 model to run P&O at 1 s inside coarse steps. A 7-day API re-run will not fit a Vercel function at this speed; use the Worker in the browser, or coarser `dV_ms`/`windActiveMax_s`.

## Added
- `detailed/stimulus.ts`: 1 s irradiance (Markov clear/broken/overcast, shadow on/off with 8-40 s edge ramps, cloud-edge enhancement, per-day rescale to the v1 PSH target; realised vs target < 3 %), wind (hourly Weibull means from v1 + Ornstein-Uhlenbeck turbulence with Kaimal-length integral time, TI 0.20, Poisson IEC-EOG-shaped gusts), ambient temperature (diurnal + seasonal + AR(1) day anomaly + optional cold-night offset), temperature-corrected air density, anemometer shear factor, measured series with interpolation (`measured.intervalS`). New optional `scenario.stimulus` and `measured.intervalS` fields (no migration needed).
- `detailed/run.ts`: `DetailedRun` / `runDetailed`, adaptive step (rules in the file header), window-mean forcing, decimated mean/min/max series (typed arrays), step histogram and limiter counts, worst-step record, energy summary.
- `detailed/worker.ts`: Worker message protocol with progress, cancel and transferred typed arrays (tested through a fake `post`; not yet instantiated in the web app, that is Phase 7).
- `plant.ts`: `setEnv`, `stepHint`, `anemShear`.

## Accuracy of the adaptive step (12 h tests, and 24 h with seeds 1 and 2, SoC 25 %)
Against a fixed 1 s run with the same stimulus: PV energy -0.04 % / -0.37 %, wind +0.66 % / +0.2 %, loads 0.00 %, final SoC -0.06 % / -0.12 %. A looser P&O cap (5-10 s) gave +2.2 % PV error, so it is kept at 2 s.

## Bugs found and fixed (all pre-existing in Phase 2/4c)
1. **Newton failed at low irradiance (40-100 W/m2)** in the Phase 4c plant (reproduced on the original zip): the CC1 fixed loss kept drawing input current from a collapsing PV node. Input current now follows the controller demand and is reduced only by output limits; softplus on delivered power.
2. **Newton stalled on regime switches** (cloud lifts in float mode; dawn): the CC1 demand is a flat plateau above Vref. Fixes: Euclidean merit line search, Levenberg-Marquardt rescue, alternative starting points for the PV node (tried before the costly gmin homotopy), 0.05 A/V slope above Vref, PV I(V) bracket widened above Voc. The CV limit is now a C1 smoothstep over 0.4 V (exactly 0 at the set-point) instead of a 0.03 V logistic. Before: up to 742 failed steps in 7 days and KCL residuals up to 0.7 A, with a heatsink temperature of -37 C as a symptom. Now 0 failed steps, residual 1e-10 A, closure 2e-10 (1 d and 7 d).
3. **CC2 PI was unstable at plant steps above about 0.6 s** (kp + ki*ds < 0.28 rule). The integrator step is clamped to 0.25 s; the stepper holds <= 0.5 s until the bus is within 0.15 V of the set-point.
4. Wind generator: Jacobian by implicit-function theorem (was 3 root solves), result cache, flat rectifier tables. Newton loop restamps once per iteration (was 3x).
Behaviour changes to note: CC1 absorption now regulates 0.03-0.15 V below the set-point under load (smoothstep CV limit); CC1 "output-limited" test moved from 0.08 V to 0.15 V below the set-point. All Phase 2-4 tests still pass.

## Assumptions introduced (all `assumed`)
Regime mean dwell 100/70/120 min, shadow mean 150 s, edge ramp 8-40 s, enhancement 0.05-0.25, regime levels 1 / (0.12+0.2 kappa) / depth 0.12-0.5; TI 0.20, gust rate 0.3/h, gust amplitude 3.3 sigma/(1+0.1 D/L1); OU turbulence (-2 slope against -5/3 for von Karman); seasonal amplitude 3.5 K, anomaly sd 1.5 K, phi 0.7, clear-day swing factor 0.75-1; shear exponent 0.2. Step rules: relG 5 %, absG 10 W/m2, dV 1 m/s, settle 10 s, P&O settled cap 2 s, wind-active cap 5 s.

## Limits
- Controllers run once per plant step (P&O, CC2 PI, manager); at coarse steps P&O is not at its 1 s rate, hence the 2 s cap. Faster-than-step bus transients (load dump) are only resolved while an event or regulation error forces short steps.
- The plant is driven by window means: fluctuations faster than the step are averaged out (about 0.5 % wind-energy effect estimated from the OU spectrum, measured 0.2-0.7 %).
- Faults (Phase 6) are not applied by `DetailedRun`. No Monte Carlo yet. The web app still uses the v1 engine.
- `tsc` in the sandbox needed `npm i -D typescript@5` at the root (the full `npm install` fails on the Prisma engine download here, as before).

## Run
```
npm install && npm test -w packages/sim-core
npx tsx packages/sim-core/scripts/perf.ts        # timings; `perf.ts 2` runs one case
npx tsx packages/sim-core/scripts/compare.ts 1 1 0.25   # adaptive vs fixed 1 s (days, seed, initial SoC)
```
