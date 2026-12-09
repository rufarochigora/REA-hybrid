# 8. Deploying for the team

> For the $0 deployment (Vercel + Turso + Blob) follow `10-vercel-turso-deploy.md`. The checklist below still applies; ignore its PostgreSQL and Docker items.

## Checklist before anyone outside your computer uses it
- [ ] `NODE_ENV=production` (the server then enforces the rules below)
- [ ] `SESSION_SECRET` is 48+ random characters, unique, stored as a secret (not in Git)
- [ ] `DEMO_MODE=false` (production refuses to start otherwise)
- [ ] SMTP configured and a test code received
- [ ] HTTPS in front (Caddy, nginx, a cloud load balancer) with `COOKIE_SECURE=true`, `TRUST_PROXY=true`, `WEB_ORIGIN=https://your-domain`
- [ ] PostgreSQL with backups (nightly `pg_dump`) and the `DATA_DIR` folder backed up
- [ ] Allow-list contains only the six intended people
- [ ] `INGEST_ENABLED=false` unless the ESP32 upload endpoint is intended (then a 24+ character `INGEST_TOKEN`)
- [ ] `npm run audit:deps` shows nothing high or critical

## Simple server recipe (Docker)
Use `06-docker.md` on a small Linux VM, then put Caddy in front:
```
your-domain.example {
  reverse_proxy localhost:4000
}
```
Caddy obtains HTTPS certificates automatically.

## Without Docker
```
npm ci
npm run build
NODE_ENV=production SERVE_WEB=true node apps/api/dist/server.js   # with the environment variables set
```
Use a process manager such as systemd or pm2.

## Telemetry ingestion (optional, off by default)
When enabled, an ESP32 can `POST /api/ingest/telemetry` with `Authorization: Bearer <INGEST_TOKEN>` and the same field names as the simulated telemetry.
Records are kept only in memory for now and are marked as **measured**: storing and plotting them against simulation is the natural next step.
