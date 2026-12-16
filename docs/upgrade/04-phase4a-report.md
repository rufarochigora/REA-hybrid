# Phase 4 (part A): loads, relays, LVD, DC1/ESP32, INA226, manager. Phase 4 is NOT complete.

Added: `detailed/plant.ts`, `detailed/components/motor.ts`, `test/phase4.test.ts`. 108/108 sim-core tests, typecheck, build pass. Web and API untouched and not re-tested.

Verified: shed tiers 1→2→3 with relay release and restore on charge; LVD open/reclose with ESP32 alive; brown-out and reboot on S3 open/close.

Assumed: L1/L3 constant power at 88 % (no efficiency curve); motor constants; DC1 85 %, 1.5 W; brown-out 6.5/7.5 V, 2 s boot; LVD 2 s delay; INA226 offset 5 uV, gain 0.1 %, noise 2 uV; SoC estimate survives reboot (as if stored in NVM).

Findings
1. L3 is tier 3 in software but has no relay in the netlist, so tier 3 changes no contact. Default: netlist left as given. Fix option: add a K4 relay.
2. From the OCV table, rest voltage at 20 % SoC is 12.96 V, above the 12.8 V LVD reclose: recovery after a load-sag trip could reclose without charging (not tested).

Not done: inverter/S4 branch; PV and wind branches not yet joined to this plant (tests use a stand-in charger); ADS1115, DS18B20, anemometer, sensor cross-checks, OCV SoC correction, comms loss, watchdog, Wi-Fi bursts; relay coil flyback and GPIO failure.

Run: `npm install && npm test -w packages/sim-core`
