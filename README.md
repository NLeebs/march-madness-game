# March Madness Game

A college basketball game in the browser. Simulate a regular season, watch Selection Sunday seed a 68-team tournament, fill out your bracket, then watch the tournament play out and see how your picks score. Signed-in players get stats dashboards built from every saved bracket.

Live at **https://www.madnessgame.app**.

## How a game works

1. **Start**: pick a season year.
2. **Regular season**: the server plays every game with a possession-by-possession simulation; the browser replays the results.
3. **Selection Sunday**: conference champions and at-large teams are seeded into the field of 68.
4. **Picks**: fill out the bracket.
5. **Tournament**: the server plays the First Four and all six rounds, scores your bracket and saves it; the browser replays the games.
6. **Recap**: your score, round by round.

## Tech stack

- [Next.js 16](https://nextjs.org/) (App Router) with React 19 and TypeScript (strict)
- Redux Toolkit for the in-browser game state, TanStack Query for server data
- Tailwind CSS, shadcn/ui and framer-motion
- [Supabase](https://supabase.com/) (Postgres, Auth, row level security) for team statistics, players, brackets and dashboard stats
- Sentry for crash reports
- Vitest, Playwright and pgTAP for tests
- Deployed on Vercel

## Getting started

You need Node 24 (`^24.15.0`) and, for database work, Docker.

```bash
npm ci
# create .env.local with the variables below
npm run dev       # http://localhost:3000
```

### Environment variables

Put these in `.env.local` (it is gitignored):

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Your Supabase project. A local database (`npx supabase start`) has no team stats until the stats pipeline lands, so no year is playable there: develop against the hosted project |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Used to save brackets and count rate limits |
| `GAME_SIGNING_SECRET` | Server only, at least 32 characters, a different value per environment. Signs the tournament field; without it every new game fails |
| `NEXT_PUBLIC_APP_URL` | The site's origin, used for the API origin check. Optional `NEXT_PUBLIC_STAGING_URL` |
| `NEXT_PUBLIC_BROWSER_ANON_KEY` | localStorage key for the anonymous player id |
| `NEXT_PUBLIC_SENTRY_DSN` | Optional. Leave unset to keep crash reporting off (dev, CI and tests run this way) |

`SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are only needed in the deploy build, to upload source maps.

Team statistics for 2023-2026 are in the hosted database. There is no way to load a new season yet: that arrives with the stats pipeline ([`docs/TEAM-STATS-PIPELINE.md`](docs/TEAM-STATS-PIPELINE.md)).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Local dev server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint (flat config) |
| `npx tsc --noEmit` | Type-check |
| `npm test` | Vitest in watch mode (`npx vitest run` for a single run) |
| `npm run test:coverage` | Vitest with coverage |
| `npm run e2e` | Playwright end-to-end suite (builds the app on first run) |
| `npm run e2e:ui` | Playwright in UI mode |
| `npm run db:types` | Regenerate `types/database.ts` from the local database |

## Testing

- **Unit and integration** (`tests/`): Vitest. Route handlers are tested with their use cases mocked; the game engine is pinned by characterization tests with a seeded random number generator. Tests never touch a real database.
- **End-to-end** (`e2e/`): Playwright plays full games at phone, tablet, laptop and wide sizes against a fake backend, plus login, dashboards and crash screens. Run `npx playwright install` once for the browsers.
- **Database** (`supabase/tests/database/`): pgTAP tests for row level security, the RPCs and the stats functions. Run them against a local Supabase:

  ```bash
  npx supabase db start
  npx supabase test db
  ```

CI (GitHub Actions) runs lint, type-check, unit tests, the database tests and the end-to-end suite on every pull request and on `main`.

## Project layout

```
app/              Next.js routes: the game page, auth-gated pages and API route handlers
application/      Use cases, one function per file
infrastructure/   Repositories that wrap Supabase queries
store/            Redux slices for the game state machine
src/components/   React UI, grouped by game phase
src/functions/    Game logic: the game simulation, seeding, schedules
supabase/         Migrations, pgTAP tests and local config
e2e/              Playwright suite
docs/             Health assessment (DIAGNOSIS.md), design specs and plans
```

More detail on the architecture and conventions is in [`CLAUDE.md`](CLAUDE.md).

## Deployment

Every push to `main` deploys to production on Vercel; pull requests get preview deployments. Previews share the production database, so a preview plays and scores a tournament but doesn't save it. Database migrations in `supabase/migrations/` are applied to production by the `Deploy migrations` workflow when they reach `main`, so each migration must work with the app code that is already deployed.
