# Step 14 - Real rate limiting (design)

Roadmap: `docs/DIAGNOSIS.md` "Later" row -> step 14. Fixes finding 4 (Med): "Rate limiter is in-memory."

## Intent

The developer is cleaning up the codebase and closing risks. Finding 4 is the last open Med finding. Today's limiter (`rateLimit()` in `utils/errorHandling/middleware.ts`) keeps a module-level `Map`, so on Vercel each serverless instance counts separately and the limit barely applies. The real risk is `POST /api/bracket/simulation`: every request saves a bracket (1 `user_brackets` row, 67 `tournament_games`, 63 `user_picks`) with the service role. At today's nominal 60/min one IP could save ~86,000 brackets a day and fill the Supabase free plan's 500 MB within a day. The app must stay on the free plan.

## Goals

- A limit that holds across all Vercel instances, stored in Postgres.
- A per-minute burst limit and a per-day cap per IP on both game routes:

  | Route | Per minute | Per day |
  |---|---|---|
  | `POST /api/season` (reads only; CPU) | 20 | 500 |
  | `POST /api/bracket/simulation` (saves a bracket) | 10 | 200 |

  A real game sends one request to each route, minutes apart. The developer does not expect many real players behind one network, so per-IP limits at these numbers are acceptable.
- A **site-wide daily cap of 500 saved brackets** (all players together) on `POST /api/bracket/simulation`, checked after the per-IP limits. Per-IP limits alone let someone with a handful of addresses fill the database in days. Measured on 2026-12-02: database 45 MB, 59 brackets, bracket tables ~3.2 MB (~55 KB per bracket), busiest day so far 8 brackets. 500/day is >60x the busiest day; worst case ~27 MB/day, about 17 days of headroom to notice. When it trips the route answers 429 (`window: "global"`), the toast says "The game is very busy today. Try again tomorrow.", and the developer gets a Sentry report (throttled like the fail-open report, so one alert, not one per request).
- An over-limit request answers **429** `RATE_LIMIT_EXCEEDED` with a `Retry-After` header (seconds until the window that tripped resets), not today's 400.
- The player sees a toast instead of the crash screen, and a 429 is not reported to Sentry:
  - Tournament route: the player stays on the bracket, picks unlock, and they can press Play again.
  - Season route: the start screen has already gone (the game moves to the regular-season phase a second after Start while the request runs), so the player is sent back to the start screen and can press Start again.
  - Toast copy (builder may polish): "Too many games from your network. Try again in a minute." (or "...tomorrow" when the per-IP daily cap tripped; the global-cap copy is above; the server's error details tell which).
- Remove the in-memory limiter and fix the route comments that describe it.

## Non-goals

- Rate limiting any other route (GET dashboard routes are signed-in reads behind RLS; auth goes straight to Supabase Auth, which has its own limits).
- Per-account limits for signed-in players (considered; not needed given the expected audience).
- A general quota system, admin UI, or allowlist.
- Changing the field-token rules (a token stays reusable for 24 h; the tournament limit covers reuse).

## Anti-goals

- A real player ever landing on the crash screen because of the limit.
- The game breaking when the limiter itself fails (see fail-open below).
- Storing raw IP addresses in the database (the app sends no personal data to Sentry either).
- Anything that pushes the project off the Supabase free plan (no new paid service, no unbounded table growth).

## Constraints

- Migrations auto-apply to production on merge to `main` in parallel with the Vercel deploy, so the migration must be harmless to the currently deployed code (it is: new table and function only, nothing existing changes). The new app code must tolerate the function being briefly absent: it fails open.
- Previews (`VERCEL_ENV=preview`) share the production database. Counting there is fine (keys include the route; preview traffic is tiny).
- TDD: pgTAP tests for the function and grants before the migration; vitest for the repository, route and client handling first.
- After the migration, `npm run db:types` and commit `types/database.ts`.
- `.claude/rules/database.md` currently says only `BracketPersistenceRepository` uses the service role; that rule and `tests/unit/infrastructure/repositoryClients.test.ts` must be updated for the new repository (see below), and `CLAUDE.md` likewise.
- e2e runs against a fake backend with no database: the limiter fails open there, so e2e games are unaffected. Sentry is off in e2e, so the fail-open report is a no-op.

## Approaches considered

1. **Postgres counter (chosen).** Table + one SQL function (security invoker) that increments and checks atomically, called by the server with the service role; pg_cron prunes old rows. Free, no new vendor, pgTAP-testable in CI. Cost: one extra DB round trip per request on two routes that already use the DB.
2. **Upstash Redis (`@upstash/ratelimit`).** Purpose-built and fast, free tier fits, but adds a vendor account, secrets in Vercel, an external dependency in the request path, and nothing testable in CI without mocking.
3. **Vercel Firewall rules.** No code, but the rules live in the dashboard, outside review and tests, and Hobby-plan rate-limit support is uncertain.

The developer picked 1.

## Design

### Database (one migration)

- Table `public.rate_limits`:
  - `key text not null` - `<route>:<window>:<hashed ip>`, e.g. `tournament:minute:<hash>`; the site-wide cap uses a fixed key such as `tournament:global:day`.
  - `window_start timestamptz not null`.
  - `count integer not null`.
  - primary key `(key, window_start)`.
  - RLS enabled, no policies; revoke all from `anon`, `authenticated` (the default-privileges TRUNCATE revoke already applies).
- Function `public.check_rate_limit(p_key text, p_window_seconds integer, p_max integer) returns table(allowed boolean, retry_after_seconds integer)` (exact signature is the builder's; shape is: one call, atomic, returns whether allowed and how long until the window resets):
  - Fixed window: `window_start = to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)`.
  - `insert ... on conflict (key, window_start) do update set count = rate_limits.count + 1 returning count` - atomic under concurrency.
  - `allowed = count <= p_max`. Over-limit requests still increment (so hammering doesn't reset anything); that is fine.
  - Execute granted to `service_role` only; revoked from `public, anon, authenticated`. Anon must not be able to call it, or anyone could burn another IP's budget.
- The route needs several windows checked (tournament: minute, day, global day); one RPC call per window or one function that checks them all - builder's call. Prefer a single round trip if it stays simple.
- pg_cron job (in the same migration, documented in `supabase/cron/jobs.md`): hourly, `delete from public.rate_limits where window_start < now() - interval '2 days'`. Keeps the table tiny (a row per IP per window).
- pgTAP test file (next number in `supabase/tests/database/`): grants (anon/authenticated cannot execute or read/write the table; service_role can execute), counting within a window, the limit boundary (`p_max` allowed, `p_max + 1` denied), separate keys don't interfere, a new window resets, `retry_after_seconds` is within `(0, p_window_seconds]`, and the cron job exists.

### Server

- `infrastructure/db/RateLimitRepository.ts` - service-role client (the second service-role repository: executing `check_rate_limit` is service_role only, like `persist_bracket`). One method that calls the RPC and returns `{ allowed, retryAfterSeconds }`; throws `new Error("Failed to check rate limit: " + error.message)` on a Supabase error, per the repository pattern.
- A server helper (e.g. `utils/api/rateLimit.ts`, replacing the old one) used by both routes after the origin check:
  - Client IP: `req.ip` (Vercel sets it), else the first entry of `x-forwarded-for`, else `"unknown"`.
  - IPv6 addresses are counted per /64 block (one home connection usually holds a whole /64 and can rotate within it); IPv4 per address. IPv4-mapped IPv6 (`::ffff:a.b.c.d`) counts as the IPv4 address. Unit-test the normalisation (full and compressed forms).
  - Key hash: HMAC-SHA256 of the IP with `GAME_SIGNING_SECRET` (already required server-side, at least 32 chars), hex, truncated is fine. Builder's call: a dedicated salt env var is not needed. No raw IP is stored.
  - Checks the minute window, then the day window, then (tournament only) the site-wide cap, with the route's limits. A request denied by an earlier check does not reach the global counter, so per-IP spam can't burn the site-wide budget past its own per-IP allowance (constants next to each route, or a small config map in the helper).
  - Over limit: throw a new `RateLimitError` (`AppError` subclass, status 429, code `RATE_LIMIT_EXCEEDED`, carrying `retryAfterSeconds` and which window tripped). `handleApiError` sets the `Retry-After` header for it and includes `details: { retryAfterSeconds, window: "minute" | "day" }` in the body.
  - Fail open: if the repository throws (DB down, function missing during the deploy race), allow the request and report the error to Sentry server-side (`Sentry.captureException`, tagged `source: "rate-limit"`, like `utils/api/authFailure.ts`).
  - Report throttling: fail-open and global-cap reports go out at most once per server instance per 5 minutes per kind (a small in-memory timestamp; losing it on a cold start only means one extra report). An outage must not flood the developer's inbox or the Sentry quota.
- Remove `rateLimit()` and `rateLimitMap` from `utils/errorHandling/middleware.ts` and the `rateLimit` option from `createSecurityMiddleware` in `apiSecurity.ts`; update the route comments.
- Integration tests (`tests/integration/`): each route answers 429 with `Retry-After` and the details when the helper denies, 200/201 when allowed, and still succeeds when the repository throws (fail open). Existing test `bracketSimulation.test.ts:158` changes from expecting the in-memory 400 behaviour. Unit tests for the helper (IP extraction, hashing, minute-before-day order, error shape) with the repository mocked.

### Client

Note: a season 429 can arrive before the start screen has gone (the request is fast and the transition takes a second), or after. The handling must work in both cases.

- `apiError` already carries the server's status/code. Add a way to recognise a rate-limit error (e.g. `isRateLimitError(error)` in `src/utils`).
- `usePlayTournament` / `usePlaySeason`: `throwOnError` becomes a function that returns `false` for a rate-limit error (so the boundary, the crash screen and `reportCrash` never see it). `useRethrowPlaySeasonError` skips rate-limit errors too.
- `PlayTournamentButton`: on a rate-limit error show the toast (`sonner`), reset `submittedRef` so the picks unlock and Play works again.
- Season: on a rate-limit error show the toast and return the game to the start screen (`appStateActions.activateStartScreen` plus whatever season/transition state must be cleared so Start works again; builder decides the exact reset). Must work even though `StartButton` has unmounted by the time the response arrives - handle it where the mutation's `onError` (hook-level, like `onSuccess`) or the game (`App`) can still dispatch.
- Component tests: the tournament button unlocks and toasts on 429; the season path returns to the start screen and toasts; neither throws to the boundary. Other errors still reach the boundary.

### Docs

- `docs/DIAGNOSIS.md`: mark finding 4 fixed in step 14; add step 14 to the roadmap table and remove "Real rate limiting" from the Later row.
- `.claude/rules/database.md` and `CLAUDE.md`: the service role is used by `BracketPersistenceRepository` and `RateLimitRepository`; describe `rate_limits` / `check_rate_limit` / the prune job.
- `CLAUDE.md` "Persisting a bracket": "rate-limited" -> "rate-limited per IP in Postgres (429)".

## Left to the builder

- Exact function signature (one call for both windows vs two calls).
- File and constant locations for the limits.
- Hash truncation length.
- Exact season reset sequence and toast wording.
- pgTAP file number.

## Review follow-ups (2026-12-02)

A code review of the built branch changed these points; they supersede the text above where it differs.

- **Daily windows group IPv6 by /48** (the minute window stays per /64). ISPs hand a subscriber a /56 or /48, so per-/64 daily keys let one subscriber multiply the daily allowance by rotating addresses.
- **Tournament per-IP daily limit is 100** (was 200), a fifth of the site-wide cap, so one network can't use up the day alone.
- **The site-wide cap counts saved brackets, not requests.** `check_rate_limits` takes `p_increments boolean[]`; the route checks `tournament:global:day` without counting, and `countSavedBracket()` counts it after `playTournament` returns a `bracketId` (never on a preview, a 400 or a failed save). It never throws. Concurrent saves can overshoot 500 by a few; that is fine.
- **Any 429 is a toast.** A 429 without our limiter's details (e.g. Vercel's firewall) becomes a minute `RateLimitError`, using `Retry-After` when present (else 60 s).
- **Toast copy uses the retry time** ("Try again in about 5 hours"), because the daily windows reset at UTC midnight, which is the same evening in the US, not "tomorrow".
- **The handled season 429 is removed from the mutation cache**, which outlives the game page, so client navigation back to `/` does not toast it again.
- **A cheap in-memory burst limit (60/minute per IP and route, per instance) runs before body validation** on both routes, so malformed bodies and forged tokens are capped too. It is far above the Postgres minute limits, so real players never meet it; the map clears expired entries past 10,000 keys.
