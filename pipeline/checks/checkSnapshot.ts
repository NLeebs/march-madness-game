import type { CheckLine, StatChange, StatName, TeamStatColumns } from "@/models/teamRegistry";
import type { SeasonPlan } from "@/pipeline/registry";
import type { buildTeamSeasonStats, TeamSeasonStatsEntry } from "@/pipeline/transform";
import {
  AVERAGED_STATS,
  BASELINE_2026,
  LIMITS,
  RANGES,
  RANK_NAMES,
  STAT_NAMES,
  type AveragedStat,
} from "./limits";

/** The snapshot to compare with. */
export interface SnapshotSummary {
  /** Null when the snapshot doesn't say. */
  gamesCounted: number | null;
  /** By CBBD team id. */
  stats: Map<number, TeamStatColumns>;
}

export interface CheckInput {
  built: ReturnType<typeof buildTeamSeasonStats>;
  plan: SeasonPlan;
  /** The season has a published snapshot, so the team sync can't fix its rows. */
  frozen: boolean;
  /** The season's last snapshot: no game may be missing. */
  final: boolean;
  /** CBBD team id -> school. */
  schools: Map<number, string>;
  /** The season's latest published CBBD snapshot; null for its first. */
  previous: SnapshotSummary | null;
}

export interface CheckResult {
  /** The snapshot would be wrong or break the game: nothing may be written. */
  stops: string[];
  /** The draft is saved, and only the owner may publish it. */
  holds: string[];
  /** Every check, passed or not. */
  lines: CheckLine[];
  biggestChanges: StatChange[];
  missingGames: number;
}

/** The name of that check's line. Stored with a snapshot, and read again by `stats:publish --final`. */
export const MISSING_GAMES = "Missing games";

/** How many changes the report lists per kind of stat. */
const CHANGES_LISTED = 10;
/** So that a move of exactly 0.01 isn't held for the 17th decimal. */
const MARGIN = 1e-9;

/** False for NaN, so an average we can't compute is never within a limit. */
const within = (value: number, limit: number) => Math.abs(value) <= limit + MARGIN;

const limitOf = (stat: AveragedStat, limits: { percentage: number; possessions: number }) =>
  stat === "possessions" ? limits.possessions : limits.percentage;

const show = (stat: StatName, value: number) => value.toFixed(stat === "possessions" ? 2 : 4);

/** The mean of every stat over the teams. NaN without teams. */
export function leagueAverages(stats: Iterable<TeamStatColumns>): Record<StatName, number> {
  const rows = [...stats];
  const mean = (stat: StatName) => rows.reduce((sum, row) => sum + row[stat], 0) / rows.length;
  // cast: fromEntries loses the key type of a complete list
  return Object.fromEntries(STAT_NAMES.map((stat) => [stat, mean(stat)])) as Record<StatName, number>;
}

/** Judges a computed snapshot before anything is written. */
export function checkSnapshot(input: CheckInput): CheckResult {
  const stops: string[] = [];
  const holds: string[] = [];
  const lines: CheckLine[] = [];
  /** Adds a check's line, and its problems to `list`. */
  const add = (list: string[], name: string, detail: string, problems: string[]) => {
    lines.push({ name, passed: problems.length === 0, detail });
    list.push(...problems);
  };

  const { built, plan, previous } = input;
  const outOfRange = rangeProblems(input);
  add(stops, "Values in range", `${built.teams.length} teams, ${outOfRange.length} values out of range`, outOfRange);
  const incomplete = plan.changes.needsAttention
    .filter(({ issue }) => issue === "no logo" || issue === "no mascot" || issue === "no primary colour")
    .map(({ school, issue }) => `${school}: ${issue}`);
  add(stops, "Logo, mascot and main colour", `${incomplete.length} missing`, incomplete);
  const strays = teamProblems(input);
  add(stops, "Same teams as CBBD", `${strays.length} teams on one side only`, strays);

  const missingGames = built.leftOut.length + built.gamesNotFinal;
  add(holds, ...missingGamesCheck(input, missingGames));
  add(holds, ...gamesCountedCheck(built.gamesCounted, previous));
  add(holds, ...averagesCheck(built.teams, previous));
  add(holds, ...gamesPerTeamCheck(input));

  return { stops, holds, lines, biggestChanges: biggestChanges(input), missingGames };
}

type Check = [name: string, detail: string, problems: string[]];

const schoolOf = ({ schools }: CheckInput, id: number) => schools.get(id) ?? `CBBD team ${id}`;

function rangeProblems(input: CheckInput): string[] {
  const { possessions, rank } = RANGES;
  return input.built.teams.flatMap((team) => {
    const problem = (stat: StatName, range: string) =>
      `${schoolOf(input, team.cbbdTeamId)}: ${stat} is ${team[stat]}, not ${range}`;
    return STAT_NAMES.flatMap((stat) => {
      const value = team[stat];
      if (stat === "possessions") {
        const inRange = value >= possessions.min && value <= possessions.max;
        return inRange ? [] : [problem(stat, `between ${possessions.min} and ${possessions.max}`)];
      }
      if (stat === "rpi_rank" || stat === "schedule_strength_rank") {
        const inRange = Number.isInteger(value) && value >= rank.min && value <= rank.max;
        return inRange ? [] : [problem(stat, `a rank from ${rank.min} to ${rank.max}`)];
      }
      return value > 0 && value < 1 ? [] : [problem(stat, "between 0 and 1, both excluded")];
    });
  });
}

/** Publishing needs exactly one line of stats per team of the season. */
function teamProblems({ plan, frozen }: CheckInput): string[] {
  const { dropped, differsFromCbbd, cbbdOnly } = plan.changes;
  const unlisted = frozen
    ? differsFromCbbd.filter(({ field, cbbd }) => field === "name" && cbbd === null)
    : dropped;
  return [
    ...unlisted.map(({ name }) => `${name}: has a row this season, but CBBD doesn't list it`),
    ...(frozen ? cbbdOnly.map((school) => `${school}: CBBD lists it, but the frozen season has no row for it`) : []),
  ];
}

function missingGamesCheck({ built, final }: CheckInput, missing: number): Check {
  const total = missing + built.gamesCounted;
  const share = missing / total;
  const limit = final ? 0 : LIMITS.missingGames;
  const allowed = final ? "none in the final run" : `${LIMITS.missingGames * 100}%`;
  const detail = `${missing} of ${total} (${(share * 100).toFixed(1)}%), allowed: ${allowed}`;
  return [MISSING_GAMES, detail, within(share, limit) ? [] : [`games are missing: ${detail}`]];
}

function gamesCountedCheck(counted: number, previous: SnapshotSummary | null): Check {
  const name = "Games counted";
  if (previous === null) return [name, `${counted}, the season's first snapshot`, []];
  if (previous.gamesCounted === null) {
    const unknown = "the last snapshot doesn't say how many games it counted";
    return [name, `${counted}, ${unknown}`, [unknown]];
  }
  const detail = `${counted}, last snapshot ${previous.gamesCounted}`;
  const fewer = `${counted} games counted, fewer than the last snapshot's ${previous.gamesCounted}`;
  return [name, detail, counted < previous.gamesCounted ? [fewer] : []];
}

/** Against the last snapshot, over the teams in both; for a season's first one, against 2026. */
function averagesCheck(teams: TeamSeasonStatsEntry[], previous: SnapshotSummary | null): Check {
  const name = "League averages";
  let from: Record<AveragedStat, number> = BASELINE_2026;
  let compared: TeamStatColumns[] = teams;
  if (previous) {
    const shared = teams.flatMap((team) => {
      const before = previous.stats.get(team.cbbdTeamId);
      return before ? [{ now: team, before }] : [];
    });
    if (shared.length === 0) {
      const none = "no team in common with the last snapshot";
      return [name, none, [`league averages: ${none}`]];
    }
    from = leagueAverages(shared.map(({ before }) => before));
    compared = shared.map(({ now }) => now);
  }
  const to = leagueAverages(compared);
  const limits = previous ? LIMITS.drift : LIMITS.firstSnapshot;
  const base = previous ? "the last snapshot" : "2026 on January 1";

  const move = (stat: AveragedStat) => to[stat] - from[stat];
  const problems = AVERAGED_STATS.filter((stat) => !within(move(stat), limitOf(stat, limits))).map(
    (stat) =>
      `league average of ${stat} is ${show(stat, to[stat])}, more than ${limitOf(stat, limits)} from ` +
      `${show(stat, from[stat])} (${base})`,
  );
  const largest = AVERAGED_STATS.filter((stat) => stat !== "possessions").reduce((a, b) =>
    Math.abs(move(b)) > Math.abs(move(a)) ? b : a,
  );
  const detail =
    `against ${base}: ${largest} moved ${show(largest, Math.abs(move(largest)))} (limit ${limits.percentage}), ` +
    `possessions ${show("possessions", Math.abs(move("possessions")))} (limit ${limits.possessions})`;
  return [name, detail, problems];
}

function gamesPerTeamCheck(input: CheckInput): Check {
  const { teams } = input.built;
  const describe = (team: TeamSeasonStatsEntry) => `${schoolOf(input, team.cbbdTeamId)} has ${team.gamesCounted}`;
  const fewest = teams.reduce((a, b) => (b.gamesCounted < a.gamesCounted ? b : a));
  return [
    "Games per team",
    `fewest: ${describe(fewest)}, at least ${LIMITS.minGamesPerTeam} needed`,
    teams
      .filter((team) => team.gamesCounted < LIMITS.minGamesPerTeam)
      .map((team) => `${describe(team)} games that count, fewer than ${LIMITS.minGamesPerTeam}`),
  ];
}

/** The largest single-team moves of each kind of stat. For the report only: they never hold a draft. */
function biggestChanges(input: CheckInput): StatChange[] {
  const { previous } = input;
  if (!previous) return [];
  const kinds: StatName[][] = [
    AVERAGED_STATS.filter((stat) => stat !== "possessions"),
    ["possessions"],
    ...RANK_NAMES.map((rank) => [rank]),
  ];
  const size = ({ from, to }: StatChange) => Math.abs(to - from);
  return kinds.flatMap((stats) =>
    input.built.teams
      .flatMap((team) => {
        const before = previous.stats.get(team.cbbdTeamId);
        if (!before) return [];
        const school = schoolOf(input, team.cbbdTeamId);
        return stats.map((stat) => ({ school, stat, from: before[stat], to: team[stat] }));
      })
      .filter((change) => size(change) > 0)
      .sort((a, b) => size(b) - size(a))
      .slice(0, CHANGES_LISTED),
  );
}
