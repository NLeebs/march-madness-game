import {
  MAX_OVERTIMES,
  SOS_MULTIPLIER,
  NUMBER_OF_TEAMS,
  OVERTIME_SHARE_OF_GAME,
  PERCENT_FOULS_THAT_SHOOT_FT,
} from "@/src/constants";
import { PlayedGame } from "@/types";
import { TeamStats } from "@/models";
import { requirePlayableStats } from "@/src/functions/teamStatsData/requirePlayableStats";

// One team's possession inputs and running game state. `reboundPercentage` is
// this side's rebound chance when it is DEFENDING a missed shot.
interface Side {
  turnoverRate: number;
  twoPointAttemptRatio: number;
  causeFoulPercentage: number;
  twoPointPercentage: number;
  threePointPercentage: number;
  freeThrowPercentage: number;
  reboundPercentage: number;
  score: number;
  fouls: number; // fouls committed by this side
}

// "made" = a two or three went in and possession changes,
// "switch" = possession changes any other way, "keep" = same team shoots again,
// "replay" = floor foul: the possession does not count (poss -= 1).
type PossessionOutcome = "made" | "switch" | "keep" | "replay";

// Returns true if the last free throw was missed.
const shootFreeThrows = (
  shooter: Side,
  numberOfShots: number,
  rng: () => number
): boolean => {
  let missedLastFT = false;
  for (let FT = 1; FT <= numberOfShots; FT++) {
    if (shooter.freeThrowPercentage >= rng()) {
      shooter.score++;
      missedLastFT = false;
    } else missedLastFT = true;
  }
  return missedLastFT;
};

// After a missed shot: the defense rebounds ("switch") or the offense keeps it.
const rebound = (defense: Side, rng: () => number): PossessionOutcome =>
  defense.reboundPercentage >= rng() ? "switch" : "keep";

// Shoots the free throws; a miss on the last one goes to a rebound.
const freeThrowsThenRebound = (
  offense: Side,
  defense: Side,
  numberOfShots: number,
  rng: () => number
): PossessionOutcome =>
  shootFreeThrows(offense, numberOfShots, rng) ? rebound(defense, rng) : "switch";

// Intentionally mutates the given sides' `score` and `fouls` in place: this is the game's local mutable state, not a pure function.
const playPossession = (
  offense: Side,
  defense: Side,
  rng: () => number
): PossessionOutcome => {
  // Chance of turnover
  if (offense.turnoverRate >= rng()) return "switch";

  // Was 2 or 3
  const potentialPoints = offense.twoPointAttemptRatio >= rng() ? 2 : 3;

  // Check if a foul on defense and free throws awarded
  if (offense.causeFoulPercentage >= rng()) {
    defense.fouls++;
    // Shooting Foul
    if (PERCENT_FOULS_THAT_SHOOT_FT >= rng()) {
      return freeThrowsThenRebound(offense, defense, potentialPoints, rng);
    }
    // Check for Bonus (one-and-one)
    else if (defense.fouls >= 7 && defense.fouls < 10) {
      if (offense.freeThrowPercentage >= rng()) {
        offense.score++;
        if (offense.freeThrowPercentage >= rng()) {
          offense.score++;
          return "switch";
        }
      }
      return rebound(defense, rng);
    }
    // Check for double bonus
    else if (defense.fouls >= 10) {
      return freeThrowsThenRebound(offense, defense, 2, rng);
    }
    // Normal Foul on the floor
    return "replay";
  }

  // Chance of Scoring
  const shotPercentage =
    potentialPoints === 2
      ? offense.twoPointPercentage
      : offense.threePointPercentage;
  if (shotPercentage >= rng()) {
    offense.score += potentialPoints;
    return "made";
  }
  return rebound(defense, rng);
};

export const playGame = (
  team1Stats: TeamStats,
  team2Stats: TeamStats,
  rng: () => number = Math.random
): PlayedGame => {
  requirePlayableStats(team1Stats);
  requirePlayableStats(team2Stats);

  // Functions
  const determineBiasedStat = (
    favoredStat: number,
    underdogStat: number,
    isBetter: string,
    roundToInteger?: boolean
  ) => {
    let statAdvantage =
      (Math.abs(favoredStat - underdogStat) / 2) * scheduleStrengthAdvantage;
    if (
      (favoredStat < underdogStat && isBetter === "sync") ||
      isBetter === "lower limit"
    ) {
      statAdvantage *= -1;
    }

    const biasStat = (favoredStat + underdogStat) / 2 + statAdvantage;

    if (roundToInteger) return Math.round(biasStat);
    return biasStat;
  };

  const determineBiasedReboundStats = (
    defenseRebound: number,
    offenseRebound: number,
    isDefenseFavorded: boolean
  ) => {
    if (defenseRebound + offenseRebound < 1) return defenseRebound;

    const reboundOverlapMid = Math.abs(defenseRebound + offenseRebound - 1) / 2;
    let reboundAdvantage = reboundOverlapMid * scheduleStrengthAdvantage;
    if (!isDefenseFavorded) reboundAdvantage *= -1;

    return defenseRebound - reboundOverlapMid + reboundAdvantage;
  };

  //// FAVORED TEAM ////
  // Determine which team has the advantage
  let teamFavored = team1Stats;
  let teamUnderdog = team2Stats;
  if (+team1Stats.rpi > +team2Stats.rpi) {
    teamFavored = team2Stats;
    teamUnderdog = team1Stats;
  }

  //// STRENGTH OF SCHEDULE ////
  // Strength of Schedule Adjustment
  // Adjusts weight of stats in a team's direction
  const team1SOS = +team1Stats["schedule-strength"];
  const team2SOS = +team2Stats["schedule-strength"];

  // Determine by how much a team has the advantage
  const scheduleStrengthAdvantage =
    (Math.abs(team1SOS - team2SOS) / NUMBER_OF_TEAMS) * SOS_MULTIPLIER;

  //// POSSESSIONS ////
  const teamFavoredPossessions = +teamFavored.possessions;
  const teamUnderdogPossessions = +teamUnderdog.possessions;

  const halftime = determineBiasedStat(
    teamFavoredPossessions,
    teamUnderdogPossessions,
    "sync",
    true
  );
  const possessions = halftime * 2;

  //// GAME TIME ////
  // The derivations are pure (no `rng` draws), so their order doesn't matter.
  // Their asymmetry ("upper limit" / "sync" / "lower limit", and which side
  // passes `true` to the rebound helper) is gameplay: keep it as is.
  // Turnover rate comes from the opponent's defense. `reboundPercentage` is
  // this side's rebound % when defending a miss.
  const favored: Side = {
    turnoverRate: +teamUnderdog["stats-defense"]["cause-turnover-percentage"],
    causeFoulPercentage: determineBiasedStat(
      teamFavored["stats-offensive"]["draw-foul-percentage"],
      teamUnderdog["stats-defense"]["commit-foul-percentage"],
      "upper limit"
    ),
    twoPointAttemptRatio:
      teamFavored["stats-offensive"]["two-point-attempt-percentage"],
    twoPointPercentage: determineBiasedStat(
      teamFavored["stats-offensive"]["two-point-percentage"],
      teamUnderdog["stats-defense"]["opp-two-point-percentage"],
      "upper limit"
    ),
    threePointPercentage: determineBiasedStat(
      teamFavored["stats-offensive"]["three-point-percentage"],
      teamUnderdog["stats-defense"]["opp-three-point-percentage"],
      "upper limit"
    ),
    freeThrowPercentage:
      teamFavored["stats-offensive"]["free-throw-percentage"],
    reboundPercentage: determineBiasedReboundStats(
      teamFavored["stats-defense"]["defensive-rebound-percentage"],
      teamUnderdog["stats-offensive"]["offensive-rebound-percentage"],
      true
    ),
    score: 0,
    fouls: 0,
  };
  const underdog: Side = {
    turnoverRate: +teamFavored["stats-defense"]["cause-turnover-percentage"],
    causeFoulPercentage: determineBiasedStat(
      teamFavored["stats-defense"]["commit-foul-percentage"],
      teamUnderdog["stats-offensive"]["draw-foul-percentage"],
      "lower limit"
    ),
    twoPointAttemptRatio:
      teamUnderdog["stats-offensive"]["two-point-attempt-percentage"],
    twoPointPercentage: determineBiasedStat(
      teamFavored["stats-defense"]["opp-two-point-percentage"],
      teamUnderdog["stats-offensive"]["two-point-percentage"],
      "sync"
    ),
    threePointPercentage: determineBiasedStat(
      teamFavored["stats-defense"]["opp-three-point-percentage"],
      teamUnderdog["stats-offensive"]["three-point-percentage"],
      "sync"
    ),
    freeThrowPercentage:
      teamUnderdog["stats-offensive"]["free-throw-percentage"],
    reboundPercentage: determineBiasedReboundStats(
      teamUnderdog["stats-defense"]["defensive-rebound-percentage"],
      teamFavored["stats-offensive"]["offensive-rebound-percentage"],
      false
    ),
    score: 0,
    fouls: 0,
  };

  // Below 0.5 is the favorite's ball
  const tipOff = (): boolean => rng() < 0.5;
  let favoredHasPossession = tipOff();

  // Whether the latest possession was a made two or three that put a tied or
  // trailing team ahead. After the last period, that is a buzzer beater.
  let tookLeadOnShot = false;

  const playPeriod = (length: number): void => {
    for (let poss = 1; poss <= length; poss++) {
      const [offense, defense] = favoredHasPossession
        ? [favored, underdog]
        : [underdog, favored];
      const wasAhead = offense.score > defense.score;
      const outcome = playPossession(offense, defense, rng);
      tookLeadOnShot =
        outcome === "made" && !wasAhead && offense.score > defense.score;
      if (outcome === "replay") poss -= 1;
      else if (outcome !== "keep") {
        favoredHasPossession = !favoredHasPossession;
      }
    }
  };

  //// The Game
  playPeriod(halftime);
  favored.fouls = 0;
  underdog.fouls = 0;
  playPeriod(halftime);

  //// Overtime
  // Fouls carry over from the second half.
  const overtimeLength = Math.max(
    1,
    Math.round(possessions * OVERTIME_SHARE_OF_GAME)
  );
  let overtimes = 0;
  while (favored.score === underdog.score && overtimes < MAX_OVERTIMES) {
    overtimes++;
    favoredHasPossession = tipOff();
    playPeriod(overtimeLength);
  }

  // Still tied: a coin flip, so a game always ends, even if neither team can score.
  if (favored.score === underdog.score) {
    if (rng() < 0.5) favored.score++;
    else underdog.score++;
  }

  // Return game result object
  return {
    favoredTeam: teamFavored.name,
    favoredScore: favored.score,
    favoredRPI: +teamFavored.rpi,
    underdogTeam: teamUnderdog.name,
    underdogScore: underdog.score,
    underdogRPI: +teamUnderdog.rpi,
    overtimes,
    buzzerBeater: tookLeadOnShot,
  };
};
