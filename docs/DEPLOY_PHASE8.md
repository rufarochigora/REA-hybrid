# Deployment notes (Vercel + Turso)
- Phase 7 and 8 changes are front-end, sim-core and docs only: no database schema change from these phases.
- The circuit engine runs in the browser, so the 10 s function limit in `vercel.json` does not apply to the Live view.
- The main JS bundle is about 880 kB (268 kB gzipped). Splitting the circuit view with a lazy import would reduce first load.
- `installCommand` is `npm ci`: commit `package-lock.json`.

## Smoke test after deploy
1. Log in. 2. Open a previously saved scenario. 3. Live view: Play, toggle S3, inject and clear a fault. 4. Open Component Lab. 5. Run Analysis and export CSV and PDF.
