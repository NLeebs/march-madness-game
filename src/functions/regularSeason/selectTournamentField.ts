import {
  NUMBER_OF_AT_LARGE_TEAMS_PLAYINS,
  NUMBER_OF_TOURNAMENT_TEAMS,
  NUMBER_OF_CONF_CHAMP_PLAYINS,
} from "@/src/constants";
import { ConferenceArrays, RegularSeasonTeam } from "@/types";
import { GameDataError } from "@/src/functions/generic";

export type TournamentFieldSelection = {
  /** One champion per conference, in conference-key order. */
  conferenceChampions: string[];
  /** 16-seed play-in teams in dispatch order (lowest-scoring champion first). */
  sixteenSeedPlayins: string[];
  /** 11-seed play-in teams in dispatch order. */
  elevenSeedPlayins: string[];
  /** Teams in the main field, sorted by selection score. */
  field: string[];
};

/** Every conference sends its champion, so the rest of the 68 are at-large. */
export function atLargeBids(conferenceCount: number): number {
  return NUMBER_OF_TOURNAMENT_TEAMS - conferenceCount;
}

function validateInputs(
  records: Record<string, RegularSeasonTeam>,
  conferenceArrays: ConferenceArrays
): void {
  const conferences = Object.keys(conferenceArrays);
  for (const conf of conferences) {
    const teams = conferenceArrays[conf];
    if (teams.length < 2) {
      throw new GameDataError(
        `Conference "${conf}" has ${teams.length} team(s); at least 2 teams are needed to pick a champion`,
        { conference: conf, teamCount: teams.length }
      );
    }
  }
  for (const conf of conferences) {
    for (const team of conferenceArrays[conf]) {
      if (!records[team]) {
        throw new GameDataError(
          `Team "${team}" in conference "${conf}" has no regular season record`,
          { team, conference: conf }
        );
      }
    }
  }
  const bids = atLargeBids(conferences.length);
  if (bids < NUMBER_OF_AT_LARGE_TEAMS_PLAYINS) {
    throw new GameDataError("Too many conferences for the at-large play-ins", {
      conferences: conferences.length,
      atLargeBids: bids,
    });
  }
  if (conferences.length < NUMBER_OF_CONF_CHAMP_PLAYINS) {
    throw new GameDataError("Too few conferences for the champion play-ins", {
      conferences: conferences.length,
    });
  }
  const nonChampions = Object.keys(records).length - conferences.length;
  if (nonChampions < bids) {
    throw new GameDataError(
      `Only ${nonChampions} non-champions for ${bids} at-large spots`,
      { nonChampions, atLargeSpots: bids }
    );
  }
}

/**
 * Picks the tournament field from the final regular season records.
 * Pure: does not mutate its inputs. Ties resolve by stable sort: conference
 * champions over conferenceArrays[conference] order, everything else over
 * Object.keys(records) order. Throws if a conference has fewer than two
 * teams, if a conference team has no record, or if there are fewer
 * non-champions than at-large spots (DIAGNOSIS findings 34 and 39). The
 * number of at-large bids is 68 minus the number of conferences passed in
 * (`atLargeBids`); it throws when that leaves fewer than 4 bids or when there
 * are fewer than 4 conferences for the champion play-ins.
 */
export function selectTournamentField(
  records: Record<string, RegularSeasonTeam>,
  conferenceArrays: ConferenceArrays
): TournamentFieldSelection {
  validateInputs(records, conferenceArrays);
  const bids = atLargeBids(Object.keys(conferenceArrays).length);
  const sortByTournamentScore = (arr: string[]) =>
    [...arr].sort(
      (a, b) =>
        records[b].tournamentSelectionScore -
        records[a].tournamentSelectionScore
    );
  const sortByWins = (arr: string[]) =>
    [...arr].sort((a, b) => records[b].wins - records[a].wins);

  const confChampion = (conference: string) => {
    const sortedByWins = sortByWins(conferenceArrays[conference]);
    if (records[sortedByWins[0]].wins > records[sortedByWins[1]].wins) {
      return sortedByWins[0];
    }
    const winTieArr = sortedByWins.filter(
      (team) => records[team].wins === records[sortedByWins[0]].wins
    );
    return sortByTournamentScore(winTieArr)[0];
  };

  const totalTeams = Object.keys(records);
  const conferenceChampions: string[] = [];
  Object.keys(conferenceArrays).forEach((conf) => {
    const champ = confChampion(conf);
    conferenceChampions.push(champ);
    totalTeams.splice(totalTeams.indexOf(champ), 1);
  });

  // Lowest-scoring champions go to the 16-seed play-ins.
  const remainingChampions = sortByTournamentScore(conferenceChampions);
  const sixteenSeedPlayins: string[] = [];
  for (let i = 1; i <= NUMBER_OF_CONF_CHAMP_PLAYINS; i++) {
    sixteenSeedPlayins.push(
      remainingChampions.splice(remainingChampions.length - 1, 1)[0]
    );
  }

  // Top remaining teams are at-large; the last few go to the 11-seed play-ins.
  const atLargeTeams = sortByTournamentScore(totalTeams);
  const elevenSeedPlayins: string[] = [];
  const fieldTeams = remainingChampions;
  for (let i = 0; i < bids; i++) {
    if (i < bids - NUMBER_OF_AT_LARGE_TEAMS_PLAYINS)
      fieldTeams.push(atLargeTeams[i]);
    else elevenSeedPlayins.push(atLargeTeams[i]);
  }

  return {
    conferenceChampions,
    sixteenSeedPlayins,
    elevenSeedPlayins,
    field: sortByTournamentScore(fieldTeams),
  };
}
