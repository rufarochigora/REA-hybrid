# REA Solar–Wind Hybrid Simulator

Visual, reproducible simulation platform for the REA Zimbabwe 100 W PV + 100 W wind + 256 Wh LiFePO₄ DC hybrid test rig.
**Everything it shows is simulated**; assumed values are tagged until replaced by measurements.

## Quick start
```
npm install
npm run setup     # creates apps/api/.env, local database, seeds users
npm run dev       # http://localhost:5173
```
Then press **Demo sign-in** with the test email `chigorarufaro@gmail.com` (local development only).

## Setup guides (read in order)
1. [Prerequisites](docs/setup/01-prerequisites.md)
2. [Install and run](docs/setup/02-install-and-run.md)
3. [Email sign-in](docs/setup/03-email-signin.md)
4. [Database (SQLite locally, Turso in production)](docs/setup/04-database.md)
5. [Users and access](docs/setup/05-users-and-access.md)
6. [Docker](docs/setup/06-docker.md)
7. [Testing](docs/setup/07-testing.md)
8. [Deployment](docs/setup/08-deployment.md)
9. [Troubleshooting](docs/setup/09-troubleshooting.md)
10. [Deploy on Vercel + Turso ($0)](docs/setup/10-vercel-turso-deploy.md)

Also: [Architecture](docs/ARCHITECTURE.md) · [User guide](docs/USER_GUIDE.md)

## Layout
`packages/sim-core` (engine, 58 tests) · `apps/api` (Express + Prisma) · `apps/web` (React + Vite).
