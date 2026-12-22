import type { Page, Route } from "@playwright/test";
import type { getYears } from "@/application/useCases";
import type { PlayTournamentResult } from "@/types";
import type { SimulationRequestBody } from "@/app/api/bracket/simulation/schema";
import { SeasonRequestSchema } from "@/app/api/season/schema";
import type { PlaySeasonResult } from "@/application/useCases/season/PlaySeason";
import type { ConferenceMap } from "@/models";
import { compactSeason } from "@/src/functions/regularSeason/seasonWire";
import { simulateSeason } from "@/src/functions/regularSeason/simulateSeason";
import { ROUND_POINTS } from "@/src/functions/tournament/scoreRound";
import {
  simulateTournament,
} from "@/src/functions/tournament/simulateTournament";
import type { TournamentPicks } from "@/types";
import { signFieldToken } from "@/utils/api/fieldToken";
import { E2E_YEARS, e2eTeamStats } from "../fixtures/league";
import {
  PREP_LISTS,
  SEED_UPSET_PATH,
  dashboardBrackets,
  dashboardConference,
  dashboardPrepList,
  dashboardProfile,
  dashboardSeedUpsets,
  dashboardTeam,
  dashboardUserPicks,
  dashboardUserStats,
  isDashboardYearId,
} from "../fixtures/dashboard";
import { E2E_SIGNING_SECRET, FAKE_SNAPSHOT_ID } from "./env";
import { FAKE_USER, installFakeAuth } from "./fakeAuth";
import { apiError, checkSimulationRequest } from "./simulationRequest";

export type FakeBackendOptions = {
  /**
   * Status for POST /api/bracket/simulation (default 201, answered with the played tournament).
   * A status >= 400 answers with a handleApiError-shaped body instead.
   */
  persistStatus?: number;
  /**
   * Status for POST /api/season (default 200, answered with the played season and its signed
   * field token). A status >= 400 answers with a handleApiError-shaped body instead.
   */
  seasonStatus?: number;
  teamStatsDelayMs?: number;
  /** Replaces the league served by /api/team-statistics (e.g. a deliberately broken one). */
  teamStats?: (yearId: string) => ConferenceMap;
  /** Mark every tournament game as an overtime buzzer beater, so each played game has a badge. */
  flagEveryGame?: boolean;
  /** Serve the dashboard endpoints (user-scoped ones for FAKE_USER only; others get 403). */
  dashboard?: boolean;
};

export type FakeBackend = {
  persistRequests: SimulationRequestBody[];
  seasonRequests: { yearId: string }[];
  requestedPaths: string[];
  unhandled: string[];
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

/**
 * Answers a dashboard endpoint, or returns undefined when the path is not one. Reads are
 * GET-only; user-scoped endpoints return 403 for any user other than FAKE_USER.
 */
function dashboardResponse(pathname: string): { body: unknown; status: number } | undefined {
  const ok = (body: unknown) => ({ body, status: 200 });
  const notFound = { body: { error: "Not found" }, status: 404 };
  const forbidden = { body: { error: "Forbidden" }, status: 403 };

  const userScoped = pathname.match(
    /^\/api\/(profile|brackets|user-statistics|pick-count)\/([^/]+)(?:\/([^/]+))?$/,
  );
  if (userScoped) {
    const [, kind, rawUser, rawYear] = userScoped;
    if (decodeURIComponent(rawUser) !== FAKE_USER.id) return forbidden;
    if (kind === "profile") return rawYear ? undefined : ok(dashboardProfile);
    const yearId = rawYear ? decodeURIComponent(rawYear) : "";
    if (!isDashboardYearId(yearId)) return notFound;
    if (kind === "brackets") return ok(dashboardBrackets(yearId));
    if (kind === "user-statistics") return ok(dashboardUserStats(yearId));
    return ok(dashboardUserPicks(yearId));
  }

  const team = pathname.match(/^\/api\/team\/([^/]+)$/);
  if (team) {
    const row = dashboardTeam(decodeURIComponent(team[1]));
    return row ? ok(row) : notFound;
  }
  const conference = pathname.match(/^\/api\/conference\/([^/]+)$/);
  if (conference) {
    const row = dashboardConference(decodeURIComponent(conference[1]));
    return row ? ok(row) : notFound;
  }

  const seeds = pathname.match(new RegExp(`^${SEED_UPSET_PATH}/([^/]+)$`));
  if (seeds) {
    const yearId = decodeURIComponent(seeds[1]);
    return isDashboardYearId(yearId) ? ok(dashboardSeedUpsets(yearId)) : notFound;
  }
  for (const list of PREP_LISTS) {
    if (!pathname.startsWith(`${list.path}/`)) continue;
    const yearId = decodeURIComponent(pathname.slice(list.path.length + 1));
    if (yearId.includes("/")) continue;
    return isDashboardYearId(yearId) ? ok(dashboardPrepList(yearId, list)) : notFound;
  }
  return undefined;
}

export async function installFakeBackend(
  page: Page,
  opts: FakeBackendOptions = {},
): Promise<FakeBackend> {
  const backend: FakeBackend = {
    persistRequests: [],
    seasonRequests: [],
    requestedPaths: [],
    unhandled: [],
  };

  await installFakeAuth(page);

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();
    backend.requestedPaths.push(pathname);

    if (method === "GET" && pathname === "/api/years") {
      const years: Awaited<ReturnType<typeof getYears>> = E2E_YEARS;
      return json(route, years);
    }

    const stats = pathname.match(/^\/api\/team-statistics\/([^/]+)$/);
    if (method === "GET" && stats) {
      const yearId = decodeURIComponent(stats[1]);
      if (!E2E_YEARS.some((y) => y.id === yearId)) {
        return json(route, { error: "Unknown year" }, 404);
      }
      if (opts.teamStatsDelayMs) {
        await new Promise((resolve) =>
          setTimeout(resolve, opts.teamStatsDelayMs),
        );
      }
      return json(route, (opts.teamStats ?? e2eTeamStats)(yearId));
    }

    const rules = pathname.match(/^\/api\/tournament-scoring-rules\/([^/]+)$/);
    if (method === "GET" && rules) {
      return json(route, {
        tournamentScoringRuleId: `e2e-rules-${decodeURIComponent(rules[1])}`,
        message: "Tournament scoring rules ID received",
      });
    }

    if (method === "POST" && pathname === "/api/season") {
      const parsed = SeasonRequestSchema.safeParse(request.postDataJSON());
      if (!parsed.success) {
        const failure = apiError(
          400,
          "Request validation failed",
          "VALIDATION_ERROR",
          parsed.error.issues.map((err) => ({
            field: err.path.join("."),
            message: err.message,
            code: err.code,
          })),
          "/api/season",
        );
        return json(route, failure.body, failure.status);
      }
      const body = { yearId: parsed.data.yearId as string };
      backend.seasonRequests.push(body);
      const status = opts.seasonStatus ?? 200;
      if (status >= 400) {
        const failure = apiError(status, "e2e simulated failure", undefined, undefined, "/api/season");
        return json(route, failure.body, failure.status);
      }
      const teamStats = (opts.teamStats ?? e2eTeamStats)(body.yearId);
      let wire: ReturnType<typeof compactSeason>;
      try {
        wire = compactSeason(simulateSeason(teamStats));
      } catch (error) {
        // Like the route: a league the engine rejects (GameDataError) is a server error.
        const message = error instanceof Error ? error.message : "season failed";
        const failure = apiError(500, message, undefined, undefined, "/api/season");
        return json(route, failure.body, failure.status);
      }
      const { selection } = wire;
      const result: PlaySeasonResult = {
        ...wire,
        yearId: body.yearId,
        fieldToken: signFieldToken(
          {
            yearId: body.yearId,
            snapshotId: FAKE_SNAPSHOT_ID,
            field: {
              tournamentTeams: selection.field,
              playinTeams: {
                elevenSeeds: selection.elevenSeedPlayins,
                sixteenSeeds: selection.sixteenSeedPlayins,
              },
            },
          },
          { secret: E2E_SIGNING_SECRET },
        ),
      };
      return json(route, result, status);
    }

    if (method === "POST" && pathname === "/api/bracket/simulation") {
      const body = request.postDataJSON() as SimulationRequestBody;
      backend.persistRequests.push(body);
      const status = opts.persistStatus ?? 201;
      if (status >= 400) {
        const failure = apiError(status, "e2e simulated failure");
        return json(route, failure.body, failure.status);
      }
      // Validates like the route (strict schema, league teams, consistent picks), so a body
      // the real route would refuse fails here too, then plays the tournament like the route.
      const teamStatsFor = opts.teamStats ?? e2eTeamStats;
      const checked = checkSimulationRequest(body, teamStatsFor);
      if ("error" in checked) return json(route, checked.error.body, checked.error.status);
      const teamStats = teamStatsFor(checked.signed.yearId);
      // cast: the schema's inferred types are looser than the game's (see playTournamentPost.ts).
      const { playin, rounds, roundPoints, score } = simulateTournament({
        field: checked.signed.field,
        picks: checked.request.picks as TournamentPicks,
        teamStats,
        points: ROUND_POINTS,
      });
      if (opts.flagEveryGame) {
        [playin, ...Object.values(rounds)].forEach((games) =>
          games.forEach((game) => Object.assign(game, { overtimes: 1, buzzerBeater: true })),
        );
      }
      const result: PlayTournamentResult = { playin, rounds, roundPoints, score, bracketId: "e2e-bracket" };
      return json(route, result, status);
    }

    if (opts.dashboard && method === "GET") {
      const answer = dashboardResponse(pathname);
      if (answer) return json(route, answer.body, answer.status);
    }

    backend.unhandled.push(`${method} ${pathname}`);
    return json(route, { error: "Not handled by the e2e fake backend" }, 501);
  });

  return backend;
}
