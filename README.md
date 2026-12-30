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
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Your Supabase project: the hosted one, or a local stack (see [Local database](#local-database)) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Used to save brackets and count rate limits |
| `GAME_SIGNING_SECRET` | Server only, at least 32 characters, a different value per environment. Signs the tournament field; without it every new game fails |
| `NEXT_PUBLIC_APP_URL` | The site's origin, used for the API origin check. Optional `NEXT_PUBLIC_STAGING_URL` |
| `NEXT_PUBLIC_BROWSER_ANON_KEY` | localStorage key for the anonymous player id |
| `NEXT_PUBLIC_SENTRY_DSN` | Optional. Leave unset to keep crash reporting off (dev, CI and tests run this way) |
| `CBBD_API_KEY` | Only for loading team stats: a free key from [CollegeBasketballData.com](https://collegebasketballdata.com). Never read by the app |

`SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are only needed in the deploy build, to upload source maps.

### Local database

A fresh local stack has no teams or stats. Load a season to play it, without the hosted project:

```bash
npx supabase start
npm run stats:refresh -- --local --season 2026 --day 2026-03-15 --write
```

The first run also adds the conferences, programs and rounds the game needs. Then point the two `NEXT_PUBLIC_SUPABASE_*` variables and `SUPABASE_SERVICE_ROLE_KEY` at the local stack (`npx supabase status -o env`).

## Loading a season

During the season this happens by itself: see [The weekly job](#the-weekly-job). By hand, team stats come from CollegeBasketballData.com with one command. It syncs the season's teams, computes the stats, checks them and publishes them:

```bash
npm run stats:refresh -- --season 2027                                    # dry run: checks everything, writes nothing
npm run stats:refresh -- --season 2027 --write --confirm-project <ref>    # hosted project
npm run stats:refresh -- --season 2027 --write --local                    # local stack
```

- **Days:** the stats cover games up to the end of a day, 10:00 UTC the next morning. The default is the last finished day; `--day YYYY-MM-DD` picks another. Re-running a day with the same stats does nothing.
- **Exit codes:** 0 = published, or nothing to do; 2 = held; 1 = stopped or failed, or a dry run that `--write` would refuse. The report says why.
- **Held** means a check failed (too many games missing, league averages moved too far, a team with fewer than 5 games). The stats are saved as a draft and players keep the last good ones. Read the draft, then publish it if it is right:

  ```bash
  npm run stats:report -- --season 2027          # list the season's snapshots
  npm run stats:report -- --snapshot <id>        # one snapshot, with its checks
  npm run stats:publish -- --snapshot <id> --write --confirm-project <ref>
  ```

- **Stopped** means the data can't be used (for example a team without a mascot or main colour). No stats are saved, so there is nothing to publish: fix what the report names and run it again.
- **`--draft-only`** saves a draft without publishing. **`--final`** marks the season's last snapshot, which can't be changed later: any missing game holds it, and `stats:publish --final` refuses a draft with missing games that wasn't held for them.
- **A season's teams freeze** at its first published snapshot: names, colours and conferences no longer change after that.
- **A new season creates itself:** the first `--write` run from January 1, 10:00 UTC, adds the season and its scoring rules. On the hosted project any other season that isn't there yet is refused, so a typo can't create one. A local database takes any season.
- **A new Division I school** is playable at once and shows a basketball until it has a logo. Add the logo as `public/team-logos/<school>.png`, with the exact file name the report or the "Admin to-do" issue shows: a PNG of 250x250 with a transparent background, under 20 KB. No code changes; a cached basketball can take a few hours to go away.
- **API calls:** a run uses about 12 of the free key's 1,000 a month. Responses are kept for the day in `.cache/cbbd/`; `--refresh` fetches them again.

### The weekly job

The GitHub Actions workflow *Team stats* wakes up every morning at 11:17 UTC and publishes what is due: the stats of December 31, of every Sunday, and of Selection Sunday as the season's final snapshot (or of a later day, if you published one by hand before the final was out). On other mornings it does nothing. Whatever fails or is held is tried again the next morning. From April on it checks once a month that CBBD's data can still be read, and in December that nothing would stop the coming season.

- **The issue "Team stats job needs attention"** opens when a problem lasts until a second morning (at once when the job can't tell what is due, or when the off-season check fails). It says what is wrong and what you can do, always shows the latest report, and closes itself once the problem is over.
- **The issue "Admin to-do"** is your to-do list. The part between the two hidden markers is the job's: it adds a school without a logo (with one comment, so you get one email) and ticks it once its file is on `main`. Everything else in the issue is yours to edit; the job never changes it. If you close the issue, it comes back only for a school that wasn't listed before.
- **By hand:** Actions, *Team stats*, *Run workflow*:
  - *Run what is due*: the same as every morning.
  - *Check only*: shows what it would do; writes nothing.
  - *Release a held draft*: publishes the draft whose snapshot id the issue shows. The id changes every morning, so take it from the issue, not from an email.
- **A red run** means that the job couldn't report: it didn't start, or an issue couldn't be read or written. A refused release is red too.
- **If the job stops running**, Sentry's cron monitor `team-stats-job` sends an alert after two missed days. GitHub may have switched the schedule off: Actions, *Team stats*, *Enable workflow*.
- **Settings:** the GitHub environment `team-stats` (only for `main`) holds the secrets `CBBD_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` and the variable `SENTRY_DSN`.

`npm run stats:scheduled` is the job's command; without `--write` it is *Check only*.

Design and roadmap: [`docs/TEAM-STATS-PIPELINE.md`](docs/TEAM-STATS-PIPELINE.md).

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
| `npm run stats:refresh` | Load a season's team stats ([Loading a season](#loading-a-season)) |
| `npm run stats:report` / `stats:publish` | Read a stats snapshot / publish a held one |
| `npm run stats:scheduled` | What the weekly job runs ([The weekly job](#the-weekly-job)); shows what is due without `--write` |
| `npm run stats:sync-teams` | Compare or sync only a season's teams |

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
pipeline/         Team stats pipeline (command line only, never imported by the app)
supabase/         Migrations, pgTAP tests and local config
e2e/              Playwright suite
docs/             Health assessment (DIAGNOSIS.md), design specs and plans
```

More detail on the architecture and conventions is in [`CLAUDE.md`](CLAUDE.md).

## Deployment

Every push to `main` deploys to production on Vercel; pull requests get preview deployments. Previews share the production database, so a preview plays and scores a tournament but doesn't save it. Database migrations in `supabase/migrations/` are applied to production by the `Deploy migrations` workflow when they reach `main`, so each migration must work with the app code that is already deployed.
