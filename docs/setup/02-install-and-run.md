# 2. Install and run on your computer

1. Unzip `hybrid-sim.zip`, then in VS Code choose **File → Open Folder…** and pick the `hybrid-sim` folder.
2. Open a terminal (**Terminal → New Terminal**) in that folder and run:

```
npm install
npm run setup
npm run dev
```

What each command does:

| Command | What happens |
|---|---|
| `npm install` | Downloads dependencies, builds the simulation engine (`packages/sim-core`) and generates the database client. Needs internet. Takes a few minutes the first time. |
| `npm run setup` | Creates `apps/api/.env` with a **random secret** and `DEMO_MODE=true`, creates the local SQLite database, and adds the six allow-listed users and the default design parameters. Safe to run again: it never overwrites an existing `.env`. |
| `npm run dev` | Starts the API on <http://localhost:4000> and the web app on <http://localhost:5173>. |

3. Open <http://localhost:5173>.
4. Sign in. Because `DEMO_MODE=true`, you will see a **Demo sign-in (localhost)** button: type one of the allow-listed
   emails (use the test email `chigorarufaro@gmail.com`) and press it. No email is needed on your own computer.
   For real email codes see `03-email-signin.md`.

## What you should see
- An amber banner: "SIMULATION: values are modelled, not measured…".
- **Live System View** with an animated diagram. Press **Play** (try 600×). Click S1, S2, S3, SW-B or any load to operate it.

## Useful commands
```
npm run dev          # API + web together
npm run dev -w apps/api     # only the API
npm run dev -w apps/web     # only the web app
npm test             # simulation + API unit tests
npm run typecheck    # TypeScript checks
npm run lint         # ESLint
npm run build        # production build of everything
npm run sim -- --help       # run the simulation from the command line, no web needed
npm run db:setup     # re-create tables and re-seed users/design parameters
```

## Run the simulation without the website
```
npm run sim -- --preset cloudy --days 7 --seed 42
npm run sim -- --compare --days 7
npm run sim -- --days 3 --csv out.csv
```

Something went wrong? See `09-troubleshooting.md`.
