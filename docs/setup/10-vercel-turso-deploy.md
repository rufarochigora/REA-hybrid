# 10. Deploy on Vercel Hobby + Turso Free ($0)

Architecture: GitHub -> Vercel (static web app from `apps/web/dist` + one serverless function `api/index.js` running the Express API) -> Turso (database) + Vercel Blob (CSV files) + Gmail SMTP (sign-in codes).

## 10.1 One-time steps
1. Push the repository to GitHub (check `git status`: no `.env`, no `.db`, no `backups/`).
2. Create and initialise Turso (`04-database.md`, sections 4.3-4.4) **from your computer** before the first deploy.
3. Vercel -> *Add New Project* -> import the GitHub repo. **Root Directory: repository root** (the folder with `vercel.json`). Framework preset: *Other*. Leave build settings as in `vercel.json`.
4. Storage tab -> *Create Database* -> **Blob** -> access **Private** -> connect to the project (adds `BLOB_READ_WRITE_TOKEN` automatically).
5. Settings -> Environment Variables (scope **Production**; mark secrets *Sensitive*):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `SESSION_SECRET` | 48+ random hex chars (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
| `WEB_ORIGIN` | exactly your production URL, e.g. `https://hybrid-sim.vercel.app` (no trailing slash) |
| `COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `true` (set automatically on Vercel if omitted) |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | from section 4.3 |
| `BLOB_READ_WRITE_TOKEN` | added by the Blob integration |
| `SMTP_HOST`=`smtp.gmail.com`, `SMTP_PORT`=`587`, `SMTP_SECURE`=`false`, `SMTP_USER`, `SMTP_PASS` (Gmail app password), `MAIL_FROM` | see `03-email-signin.md` |
| `DEMO_MODE` | `false` (production refuses `true`) |
| `INGEST_ENABLED` | `false` unless needed (then `INGEST_TOKEN`, 24+ chars) |

Do not set `SERVE_WEB`, `DATA_DIR`, `DATABASE_URL` or `SMTP_ALLOW_SELF_SIGNED` on Vercel. Never use `NEXT_PUBLIC_`/`VITE_` prefixes for any secret: the web app receives no server variables.
6. Deploy. Preview deployments get a different URL, so sign-in there fails the origin check by design; use the production URL.

## 10.2 Test the deployed app
1. `https://<your-app>/api/health` -> `{"ok":true,...}`.
2. Request a code for an allow-listed address; the e-mail arrives; sign in. An unknown address shows the same message and gets nothing.
3. Save a scenario, run it, download the CSV, export the PDF.
4. Redeploy (or wait), download the same CSV again: it must still work (stored in Blob).
5. `npm run db:verify:turso` from your computer shows the new rows. Vercel -> Logs shows no secrets.

## 10.3 Local development after deployment
Keep `NODE_ENV=development` and `DATABASE_URL="file:./dev.db"`; leave `BLOB_READ_WRITE_TOKEN` empty. Development never touches Turso or Blob unless you explicitly run a `*:turso` script.

## 10.4 Behaviour to know about
- Sign-in e-mails are sent after the response using `waitUntil`; a serverless function would otherwise freeze before sending.
- In-memory rate limiters are per serverless instance. The 5-codes-per-15-minutes cap per address is therefore also enforced in the database.
- Vercel limits response size to 4.5 MB for non-streamed bodies; CSVs are streamed, the PDF report is small.
- Cold starts add about a second to the first request.
- The Docker/PostgreSQL files (`Dockerfile`, `docker-compose.yml`, `06-docker.md`) are legacy and unsupported.
