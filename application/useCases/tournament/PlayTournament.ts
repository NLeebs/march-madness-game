import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { BracketPersistenceRepository } from "@/infrastructure/db/BracketPersistenceRepository";
import { ROUND_BY_NAME } from "@/infrastructure/db/roundNames";
import { getTeamStatistics } from "@/application/useCases/team/GetTeamStatistics";
import { mapBracketToPayloadGames } from "@/application/mappers/mapBracketToPayload";
import {
  buildRoundOneMatchups,
  seedTournament,
  simulateTournament,
  validateBracketPicks,
} from "@/src/functions/tournament";
import { ValidationError } from "@/utils/errorHandling";
import { verifyFieldToken } from "@/utils/api/fieldToken";
import { noServerTiming, type ServerTiming } from "@/utils/api/serverTiming";
import type { ConferenceMap } from "@/models";
import type { PersistBracketPayload } from "@/models/appStatsData";
import type { PlayTournamentResult, TournamentPicks, TournamentRound } from "@/types";

export interface PlayTournamentDto {
  fieldToken: string;
  picks: TournamentPicks;
  userId: string | null;
  anonUserId: string | null;
}

const FIELD_SIZE = 68;

/**
 * Plays the tournament on the server for a player's picks, scores it with the
 * stored round points, and saves the bracket, its games and picks in one RPC.
 * Bad input (no owner, a field team unknown for the year, inconsistent picks)
 * throws ValidationError; anything else (load or save failures) is a server
 * error. On a Vercel preview deployment (VERCEL_ENV=preview, which shares the
 * production database) it validates, plays and scores but does not save, so
 * play-tests stay out of the stats.
 */
export async function playTournament(
  { fieldToken, picks, userId, anonUserId }: PlayTournamentDto,
  timing: ServerTiming = noServerTiming
): Promise<PlayTournamentResult> {
  // Before any load: the year and field come only from the signed token.
  const { yearId, snapshotId, field } = await timing.time("verify", () =>
    verifyFieldToken(fieldToken)
  );

  if (!userId && !anonUserId) {
    throw new ValidationError("A bracket needs a userId or an anonUserId");
  }

  const fieldTeams = [
    ...field.tournamentTeams,
    ...field.playinTeams.elevenSeeds,
    ...field.playinTeams.sixteenSeeds,
  ];
  const duplicates = fieldTeams.filter((team, i) => fieldTeams.indexOf(team) !== i);
  if (duplicates.length > 0) {
    throw new ValidationError(
      `Field teams appear more than once: ${Array.from(new Set(duplicates)).join(", ")}`
    );
  }
  if (fieldTeams.length !== FIELD_SIZE) {
    throw new ValidationError(
      `The field needs ${FIELD_SIZE} teams, got ${fieldTeams.length}`
    );
  }

  const repository = new TournamentRepository();
  const loads = await timing.time("load", () =>
    Promise.allSettled([
      getTeamStatistics({ yearId, snapshotId }, timing),
      timing.time("teams", () => repository.getTeamsByYearId(yearId)),
      timing.time("rounds", () => repository.getRounds()),
      timing.time("points", () => repository.getRoundPoints()),
      timing.time("rules", () =>
        repository.findBracketScoringRulesByYearId(yearId)
      ),
    ])
  );
  // A year without scoring rules is an unknown year: the other loads may fail
  // for the same reason, so this check comes before rethrowing their errors.
  if (loads[4].status === "fulfilled" && loads[4].value === null) {
    throw new ValidationError(`Unknown year: ${yearId}`);
  }
  const { stats: teamStats } = settled(loads[0]);
  const teams = settled(loads[1]);
  const rounds = settled(loads[2]);
  const points = settled(loads[3]);
  const scoringRules = settled(loads[4]);
  if (scoringRules === null) {
    throw new ValidationError(`Unknown year: ${yearId}`);
  }

  const statsTeams = teamNamesWithStats(teamStats);
  const withoutStats = fieldTeams.filter((team) => !statsTeams.has(team));
  if (withoutStats.length > 0) {
    throw new ValidationError(
      `Field teams have no stats for this year: ${withoutStats.join(", ")}`
    );
  }

  const teamIdMap = new Map(teams.map((team) => [team.name, team.id]));
  const unknown = fieldTeams.filter((team) => !teamIdMap.has(team));
  if (unknown.length > 0) {
    throw new ValidationError(
      `Field teams are not teams of this year: ${unknown.join(", ")}`
    );
  }

  const roundOne = buildRoundOneMatchups(
    seedTournament(field.tournamentTeams),
    field.playinTeams
  );
  const problems = validateBracketPicks(roundOne, picks);
  if (problems.length > 0) {
    throw new ValidationError(`Inconsistent picks: ${problems.join("; ")}`);
  }

  const { bracket, picks: playedPicks, ...result } = await timing.time(
    "sim",
    () =>
      simulateTournament({
        field,
        picks,
        teamStats,
        points,
        rng: Math.random,
      })
  );

  const roundIdMap = new Map<TournamentRound, string>();
  rounds.forEach((round) => {
    const key = ROUND_BY_NAME[round.round_name];
    if (key !== undefined) roundIdMap.set(key, round.id);
  });

  const payload: PersistBracketPayload = {
    bracket: {
      user_id: userId ?? null,
      anon_user_id: userId ? null : anonUserId,
      year_id: yearId,
      tournament_scoring_rules_id: scoringRules.id,
      score: result.score,
    },
    games: mapBracketToPayloadGames({
      bracket,
      picks: playedPicks,
      teamIdMap,
      roundIdMap,
    }),
  };

  // Build the payload even on a preview, so a play-test catches mapping errors; only the save is skipped.
  if (process.env.VERCEL_ENV === "preview") {
    return { bracketId: null, ...result };
  }

  const bracketId = await timing.time("save", () =>
    new BracketPersistenceRepository().persistBracket(payload)
  );

  return { bracketId, ...result };
}

function teamNamesWithStats(teamStats: ConferenceMap): Set<string> {
  return new Set(
    Object.values(teamStats).flatMap((conference) => Object.keys(conference))
  );
}

/** The value of a settled load, rethrowing its error if it failed (a server error, or a ValidationError -> 400 from the stats load). */
function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}
