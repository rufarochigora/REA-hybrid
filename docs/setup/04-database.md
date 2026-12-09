# 4. Database (SQLite locally, Turso in production)

| | Local development | Production (Vercel) |
|---|---|---|
| Database | SQLite file `apps/api/prisma/dev.db` | **Turso** (hosted libSQL/SQLite) |
| Chosen by | default (`DATABASE_URL="file:./dev.db"`) | `NODE_ENV=production` / running on Vercel |
| Credentials | none | `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (server-side only) |
| CSV series | `apps/api/data/series` | Vercel Blob (private) |

PostgreSQL is **no longer supported** (the app talks to SQLite/libSQL through Prisma's libSQL driver adapter). Prisma 6.19, `engineType = "client"`.

Rules the code enforces (`apps/api/src/dbConfig.ts`):
- In production, missing `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` is a startup error. It **never** falls back to a local file.
- In development, `TURSO_*` variables are ignored, so a stray token cannot make `npm run dev` write to production data.
- `file:./dev.db` is resolved relative to `apps/api/prisma/` (as Prisma always did), so there is exactly one local database.

## 4.1 Local development (unchanged)
```
npm run setup        # first time: .env + tables + seed
npm run db:setup     # tables (prisma db push) + seed
npm run db:init -w apps/api    # alternative to prisma db push: applies prisma/sql/init.sql (no Prisma engine download)
npm run db:studio -w apps/api
```
Start fresh: delete `apps/api/prisma/dev.db`, then `npm run db:setup`.

## 4.2 Free accounts you need
GitHub (Free), Vercel (Hobby), Turso (Free), Gmail (app password for SMTP, see `03-email-signin.md`).
Do **not** add a card or upgrade any plan.

## 4.3 Create the Turso database
1. Sign up at <https://turso.tech> and install the CLI (<https://docs.turso.tech/cli/installation>); `turso auth login`.
2. `turso db create hybrid-sim` (free plan, pick the region closest to your users).
3. URL: `turso db show hybrid-sim --url` -> `libsql://hybrid-sim-<org>.turso.io`
4. Token: `turso db tokens create hybrid-sim` -> long string. **Keep it secret**; never paste it in chat, Git, or the frontend.

Put them in `apps/api/.env` (git-ignored) only if you want to run the `*:turso` scripts from your computer:
```
TURSO_DATABASE_URL=libsql://hybrid-sim-<org>.turso.io
TURSO_AUTH_TOKEN=<token>
```
Dev keeps using SQLite even with these set.

## 4.4 Initialise Turso (new, empty database)
All commands are non-destructive: tables use `CREATE ... IF NOT EXISTS`, nothing is dropped, seeding upserts by e-mail and only creates design version 1 when none exists.
```
npm run db:init:turso        # create tables + indexes
npm run db:seed:turso        # allow-listed users + default design parameters (safe to repeat)
npm run db:verify:turso      # read-only: checks every table/column/index, prints row counts
```
Verify in the Turso shell too: `turso db shell hybrid-sim "select email, active from User;"`.

## 4.5 Migrate existing local data to Turso (only if dev.db holds records you need)
Switching provider does **not** copy data. A new Turso DB is empty.
```
npm run db:backup                         # 1. local backup file in apps/api/backups/ (git-ignored, contains e-mails)
npm run db:init:turso                     # 2. tables must exist
npm run db:copy-to-turso -- --from apps/api/prisma/dev.db           # 3. DRY RUN: shows row counts, writes nothing
npm run db:copy-to-turso -- --from apps/api/prisma/dev.db --yes     # 4. copy; rows whose id already exists are skipped, never overwritten
npm run db:verify:turso
```
Do not run `db:seed:turso` before copying if you want your own user rows (names/roles) kept as they are; the seed refreshes name/role of allow-listed users.

CSV files: runs made before the migration have the CSV on your computer (`apps/api/data/series/<runId>.csv`). They are not uploaded automatically; the run record is copied but its download returns 404 on production. Re-run the scenario in production if you need that CSV (simulations are deterministic by seed).

## 4.6 Back up important data
```
npm run db:backup:turso      # all Turso rows -> apps/api/backups/turso-<timestamp>.db (plain SQLite file)
turso db shell hybrid-sim .dump > hybrid-sim.sql     # official SQL dump (alternative)
```
CSV series are in Vercel Blob (dashboard: Storage -> your store -> download), or are re-creatable by re-running the scenario. Back up before every schema change.

## 4.7 Tables
`User`, `LoginCode`, `Scenario`, `RunResult`, `DesignParams` (versioned, never overwritten), `Turbine`, `AuditLog`. JSON is stored as text. DateTime values are stored as unix-millisecond integers (what Prisma's SQLite engine always used), so existing `dev.db` files work unchanged.

## 4.8 Changing the schema later
1. Edit `apps/api/prisma/schema.prisma`.
2. Update `apps/api/prisma/sql/init.sql` to match (a test, `test/turso.test.ts`, fails if they differ).
3. Local: `npm run db:push`. Turso: `init.sql` only creates *missing tables*; for a new column on an existing table run an explicit `ALTER TABLE ... ADD COLUMN` in `turso db shell` (after a backup). `prisma db push`/`migrate` do not work against `libsql://` URLs.

## 4.9 Common errors
| Message | Cause / fix |
|---|---|
| `TURSO_DATABASE_URL is not set ... will not fall back` | Variable missing in Vercel (Settings -> Environment Variables, **Production**) or in `.env` when using `--turso`. |
| `TURSO_AUTH_TOKEN is not set` / `401`, `SERVER_ERROR` from libsql | Token missing, expired or for another database. Create a new one. |
| `Refusing to use a local SQLite file in production` | `NODE_ENV=production` locally. Use `NODE_ENV=development` for local work. |
| `DATABASE_URL must be a SQLite file URL` | Old PostgreSQL URL in `.env`; set `file:./dev.db`. |
| `missing table ...` from `db:verify` | Run `db:init` (local) or `db:init:turso`. |
| Production `/api/*` returns "Server is not configured correctly" | Read the Vercel function log; it names the missing variable. |
| `BLOB_READ_WRITE_TOKEN is required on Vercel` | Connect a Blob store to the project (see `10-vercel-turso-deploy.md`). |

## 4.10 Free-tier limits (checked December 2026; verify on the pricing pages, they change)
- **Turso Free**: 5 GB storage, 500 M rows read / 10 M rows written per month. Hitting a limit blocks further queries until the next period or an upgrade; it does not bill you unless you add a paid plan.
- **Vercel Blob (Hobby)**: 1 GB storage, 10 k simple and 2 k advanced operations per month. Over the limit, Blob access is blocked until the next 30-day cycle (no charge on Hobby). Each simulation run uses one write (advanced op) and about 1 MB (default 3-day, 1-minute scenario). So roughly **1,000 stored default runs in total** and 2,000 runs/month at most. Blocked storage makes "Run" return a clear 503 and downloads fail gracefully; the database keeps working.
- **Vercel Hobby**: personal, non-commercial use; function time/invocation caps apply.
- **Gmail SMTP**: about 500 messages/day.
