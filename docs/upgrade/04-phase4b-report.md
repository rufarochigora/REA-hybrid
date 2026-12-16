# Phase 4 (part B): K4, inverter branch, sources joined

111/111 sim-core tests, typecheck, build, eslint clean. Web and API untouched and not re-tested.

Added in `detailed/plant.ts`: K4 relay for L3 (netlist change you did not veto; L3 now sheds at tier 3); inverter branch F10 -> S4 -> INV off the post-LVD load bus (idle 10 W, loss 3 % + 2e-4 W^-1 quadratic, LVC 10.5/12.5 V, overload trip at 300 W after 1 s, trip latched), S4 default open; PV branch (PV1, S1, F1, cable, CC1 + firmware, F2, Sh1) and wind branch (WT1, K0, RD, CC2 firmware, F3, Sh2) wired to BB1. `buildLoadPlant(d, {pv, wind})`.

Tests (3 new): K4 sheds L3 at tier 3; inverter draws 110-135 W for 100 W AC and trips on 400 W; full netlist (900 W/m2, 8 m/s, all loads, 600 s): KCL < 1e-9 A, energy closure < 1e-6, bus 11.5-15 V.
A first run failed closure (0.56 %): my PV cable had both negative ends at ground, so its ledger counted a return-conductor loss the circuit never had. Wiring fixed; the component was right.

Assumed: inverter figures above, F10 10 A. Inverter AC load is a single W value, no power factor, no surge model.

Still not done (Phase 4 remainder): ADS1115, DS18B20, anemometer chain; sensor plausibility cross-checks; OCV-rest SoC correction; comms-loss fallback; watchdog; Wi-Fi current bursts; relay flyback and GPIO failure; the LVD reclose-vs-rest-voltage issue is still untested. The plant steps at fixed dt with no adaptive stepping (Phase 5).

Run: `npm install && npm test -w packages/sim-core`
