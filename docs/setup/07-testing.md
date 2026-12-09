# 7. Testing

| What | Command | Needs |
|---|---|---|
| Simulation engine (58 tests) + API unit tests | `npm test` | nothing |
| API integration tests (auth, CSRF, scenarios, PDF/CSV, audit) | `cd apps/api && npx prisma db push && npm run test:integration` | database (use `DATABASE_URL="file:./test.db"`) |
| Browser end-to-end | `npx playwright install chromium` then `npm run e2e` | `npm run setup` done, `DEMO_MODE=true` |
| Types | `npm run typecheck` | |
| Lint / format | `npm run lint` / `npm run format` | |
| Dependency audit | `npm run audit:deps` | internet |

## What the engine tests prove
- The design checks reproduce the proposal numbers (59.2 W, 90.8 W, 100.9 W PV; 168.4 Wh / 13.2 Ah battery; 1.52, 0.86, 0.56 days autonomy; 15.65 A charge; 138 W dump; 2.4 % cable drop).
- WT1 reference power points; every turbine archetype respects cut-in, cut-out, rated cap and the Betz limit; equal-area and equal-rated sizing.
- **Energy conservation** every step, for all six configurations at 1, 15 and 60 minute steps.
- Same seed ⇒ identical output; weather identical across configurations and turbines.
- Hysteresis (restore = shed + 15 points) and the 5-minute dwell.
- Fail-safes: battery disconnect brakes the turbine, comms loss opens K1–K3 but keeps essentials, overspeed trips the brake.
- A 30-day hourly run takes well under a second.

## Honest status of this delivery
The simulation engine, web app type-check, production build and server-side render of every page were run and passed.
The **API integration tests and the Playwright test were written but not executed** by the author (their sandbox could not download Prisma
engines or browsers). Run them once after installing; if one fails, see `09-troubleshooting.md` and report it.
