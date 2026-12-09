# 9. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `npm install` fails on Prisma ("binaries.prisma.sh") | Your network blocks downloads from `binaries.prisma.sh`. Use another network or ask IT to allow it. |
| `Cannot find module '@hybrid/sim-core'` | The engine was not built. Run `npm run build -w packages/sim-core`. |
| `@prisma/client did not initialize yet` | Run `npx prisma generate` in `apps/api` (or `npm install` again). |
| API crashes: `Invalid environment` | Missing `apps/api/.env`. Run `npm run setup`. |
| Login page says code invalid | Codes last 10 minutes and are single-use; request a new one. In dev look for the code in the API terminal. |
| Demo button does not show | `DEMO_MODE=true` is required, and you must browse via `localhost` on the same machine. |
| "Too many attempts" | Rate limit. Wait 15 minutes. |
| Port 4000 or 5173 busy | Change `PORT` in `apps/api/.env`; for the web app run `npm run dev -w apps/web -- --port 5174` (and set `WEB_ORIGIN` to match). |
| `403 Forbidden` on saves | `WEB_ORIGIN` in `.env` must equal the address in your browser bar (`http://localhost:5173`). |
| `mail send failed: self-signed certificate in certificate chain` | Antivirus email/HTTPS scanning or a firewall is intercepting TLS. Turn off "scan encrypted connections" in the antivirus, or (development only) set `SMTP_ALLOW_SELF_SIGNED=true` in `apps/api/.env`. Never in production. |
| Emails not arriving (Gmail) | Use an App password, not your normal password; check spam; check API logs for `mail send failed`. |
| Blank page after build | Open browser console; ensure the API is running and `/api/me` is reachable. |
| Tests pass on engine but fail on API integration | Run `npx prisma db push` first with `DATABASE_URL="file:./test.db"`. |
| Windows: `EPERM` or path errors | Move the folder out of OneDrive and use a short path. |

Still stuck? Copy the exact error text (never your `.env`) when asking for help.
