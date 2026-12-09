# 6. Docker (LEGACY, unsupported)

> **Unsupported since the Turso migration.** This set-up builds a PostgreSQL image, and PostgreSQL support was removed. Use `10-vercel-turso-deploy.md`. Kept only for reference.

(Original text follows.)

Use this to test the production shape locally or to deploy on a server with Docker.

1. Install Docker Desktop (Windows/macOS) or Docker Engine + Compose plugin (Linux).
2. Create a file called `.env` in the **project root** (next to `docker-compose.yml`):
   ```
   POSTGRES_PASSWORD=choose-a-strong-password
   SESSION_SECRET=paste-48+-random-hex-characters
   WEB_ORIGIN=http://localhost:4000
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=your.address@gmail.com
   SMTP_PASS=app-password
   MAIL_FROM="REA Hybrid Simulator <your.address@gmail.com>"
   ```
   Generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
3. Start:
   ```
   docker compose up --build
   ```
4. Open <http://localhost:4000>.

Notes
- Production mode **requires SMTP** and refuses `DEMO_MODE=true`.
- The container creates tables and seeds the allow-list on every start (idempotent).
- Over plain `http://localhost` cookies work without `Secure`. Behind HTTPS set `COOKIE_SECURE=true`, `TRUST_PROXY=true` and `WEB_ORIGIN=https://your-domain`.
- Data lives in the Docker volumes `pgdata` (database) and `apidata` (run CSVs). `docker compose down` keeps them; `docker compose down -v` deletes them.
- Logs: `docker compose logs -f api`.
