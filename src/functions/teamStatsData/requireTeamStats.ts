import type { ConferenceMap, TeamStats } from "@/models";
import type { ConferenceArrays } from "@/types";
import { GameDataError } from "@/src/functions/generic/GameDataError";
import { findTeamConference } from "./findTeamConference";

/** The loaded team stats; throws when a phase that needs them runs without them. */
export function requireConferenceMap(
  teamStats: ConferenceMap | undefined
): ConferenceMap {
  if (!teamStats) {
    throw new GameDataError("requireConferenceMap: team stats are not loaded", {});
  }
  return teamStats;
}

/** One team's stats, found through its conference; throws when any level is missing. */
export function requireTeamStats(
  teamStats: ConferenceMap | undefined,
  confArrs: ConferenceArrays,
  team: string
): TeamStats {
  const conference = findTeamConference(team, confArrs);
  const stats =
    conference === undefined ? undefined : teamStats?.[conference]?.[team];
  if (!stats) {
    throw new GameDataError("requireTeamStats: team has no stats", {
      team,
      conference,
    });
  }
  return stats;
}
