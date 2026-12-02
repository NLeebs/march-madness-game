# Step 13 - RLS-first data access (design)

Date: 2026-11-30. Roadmap step 13, `docs/DIAGNOSIS.md` finding 2.

## Intent

Today every repository reads with the service-role key, which skips Row Level Security, so per-user data is protected only by the hand-written `authorizeUserAccess` check in each route. Goals:

1. **Close finding 2 for user data.** Per-user reads go through the cookie-scoped session client, so the database's own policies (already covered by pgTAP tests 02, 05, 06, 11) protect them as well.
2. **Remove service-role reads as far as possible.** Service role remains only for genuinely privileged writes: `persist_bracket`.
3. **Protect the dashboard endpoints on the server.** The dashboard page is gated only in the browser (`app/(private)/layout.tsx` redirects logged-out visitors), and its `/api` endpoints currently answer anyone.

Non-goals: changing what any endpoint returns to a signed-in user; changing the stats jobs; real rate limiting; moving team stats off Firebase.

Anti-goals: a logged-out player can't start or finish a game; a deploy window where the tournament can't be scored.

## Approaches considered

- **A.** Session client everywhere except `persist_bracket` and `getRoundPoints` (round points are readable only by admin/scorer/organizer roles). No migration.
- **B.** A plus a migration that makes `tournament_round_scoring` publicly readable, so service role is used only for `persist_bracket`.
- **C (chosen).** B plus a server-side sign-in check on the dashboard-only endpoints.

The player picked C: it cuts service role down to the one write that needs it, and turns the dashboard protection into a real server check instead of a hidden page.

## Design

**Clients**
- Every repository reads with `createSupabaseServerClient()` (cookie session, public anon key). When there is no session (a logged-out game), it acts as `anon`.
- `persist_bracket` moves out of `TournamentRepository` into its own service-role repository (my call: it keeps the one privileged client in one obvious place). `supabaseServiceRole.ts` is then imported only there.
- Repositories are already created per call inside use cases, so `cookies()` is always called within a request.

**What each read relies on** (all policies already exist unless noted):
- Game, logged out or in: `years`, `teams`, `conferences`, `rounds`, `tournament_scoring_rules` (public select). `tournament_round_scoring` needs the new migration.
- User data: `user_brackets`, `user_total_stats` (own rows, authenticated), `get_top_picked_teams_for_user_and_year` (security invoker, reads own picks), `profiles` (public select).
- Dashboards: the `get_*_by_year` RPCs are security invoker and read `global_team_stats` / `global_conference_stats` (authenticated only) and `seed_matchup_stats` (public).

**Migration** (pgTAP test first): add a public select policy on `tournament_round_scoring` for `anon` and `authenticated`, and revoke insert/update/delete from those roles (they currently hold `GRANT ALL`; RLS already blocks writes because there are no write policies, so the revoke is defense in depth, my call). Safe with the deployed code, which reads it with service role. Then regenerate `types/database.ts`.

**Dashboard sign-in check:** new `requireSignedIn()` in `utils/api/` (same session lookup as `authorizeUserAccess`; no user, or Auth's logged-out answer (400/401/403), returns 401 `UnauthorizedError` `SIGN_IN_REQUIRED`; any other Auth error, or `getUser` throwing, is reported to Sentry and returns 503 `AUTH_UNAVAILABLE`. `authorizeUserAccess` shares the lookup (`signedInUserIdOrAuthUnavailable` in `utils/api/authFailure.ts`)). Called first in the dashboard-only routes: `teams/**` (12 routes), `seeds/first-round/upset-percentage/[yearId]`, `team/[id]`, `conference/[id]`. The four user routes keep `authorizeUserAccess` (clear 401/403 instead of empty results). Game routes (`years`, `team-statistics`, `tournament-scoring-rules`, `season`, `bracket/simulation`) and `rounds` (no caller in the app today) stay open. `years` and `rounds` read public reference data with a cookie-less anon client (`infrastructure/db/supabaseAnon.ts`) and are cached for an hour (`unstable_cache`, `s-maxage`): the session client calls `cookies()`, which made them run on every request, and `getYears` downloads the whole Firebase `team-statistics` collection (added in the PR #32 review).

**Two PRs, because of deploy ordering.** Migrations (`deploy-migrations.yml`) and Vercel deploy in parallel on merge to `main`. If code that reads round points without service role went live before the migration, every tournament would fail to score for a few minutes. So:
- **13a:** the migration and its test, plus everything else in this design except the `getRoundPoints` switch (that one read stays on service role for now).
- **13b** (after 13a's migration is live on production): switch `getRoundPoints` to the session client, so service role is left only in the persistence repository. Also the doc updates for the finished step.

**Tests**
- pgTAP: anon and authenticated can read `tournament_round_scoring` and cannot insert, update or delete it.
- Unit: each repository builds the session client, not service role (mock both client modules); the persistence repository uses service role. Update the `tournamentRepository*` tests that mock the service-role module.
- Integration: each dashboard route returns 401 when `requireSignedIn` rejects and doesn't call its use case; unit tests for `requireSignedIn`.
- E2E is unaffected (the fake backend routes every `/api` call in the browser); run it anyway before each PR.

**Docs (with the code, no docs-only PR):** finding 2 marked fixed; roadmap row 13; `.claude/rules/database.md` line on clients; the RLS policy notes; CLAUDE.md where it mentions service role.

## Left to the builder

- Exact file and class name of the persistence repository.
- Whether `requireSignedIn` and `authorizeUserAccess` share a helper. (They do since the PR #32 review: `signedInUserIdOrAuthUnavailable`.)
- Whether to manually check a signed-in dashboard on a Vercel preview (shares the production database) before merging 13b.

## Step 13b decisions (2026-12-01)

Scope grew in the PR #32 review to include DIAGNOSIS findings 65 and 66. The user approved these calls:

- **Round points:** `getRoundPoints` reads with the session client (`this.supabase`). A pgTAP check proves `anon` can run its exact query (`score, created_at, rounds(round_name)`), the join included. After this, `BracketPersistenceRepository` is the only service-role user.
- **Finding 65 (no stats that year):** `getUserTotalStatsByYearId` uses `.maybeSingle()` and returns `null` when there is no row; the route answers 200 with `null`. The dashboard shows "No brackets for this year yet" in place of the stat grids, or "Your stats for this year will show up within 30 minutes" when the player has brackets that the 30-minute `refresh_user_stats` job hasn't counted yet (added in the final review). Considered: 404 (makes "no stats" look like an error to the client and to `apiGet`). Rejected.
- **Finding 66 (session ended on the server):** when a query fails with 401 `SIGN_IN_REQUIRED` or `UNAUTHORIZED_USER_ACCESS` (the codes `requireSignedIn` and `authorizeUserAccess` send), the browser signs out locally (`supabase.auth.signOut({ scope: "local" })`). The `AuthProvider` listener clears the user, so the private layout sends the player to `/`. One info toast says "Your session ended. Please log in again." The dashboard fires about 15 queries, so the toast has a fixed id and shows only once. This needs a mounted `Toaster` (none is mounted today). Considered: keeping the player on the dashboard with a sign-in prompt. That's more UI, and the page is useless without a session. Rejected.
- **Preview check:** before merging 13b, play a logged-out game and open the signed-in dashboards on the Vercel preview.
