import type { League } from "./league.factory";

/**
 * Returns a deep copy of `league` where `conference`'s teams are split into
 * two conferences: `conference` keeps the first half, `<conference>b` gets the
 * second half. Splits `teamStats` and `conferenceArrays`; `teamArray` keeps
 * the original conference names.
 */
export function splitConference(league: League, conference: string): League {
  const copy: League = JSON.parse(JSON.stringify(league));
  const names = copy.conferenceArrays[conference];
  const half = Math.ceil(names.length / 2);
  const second = names.slice(half);
  const statsOfConference = copy.teamStats[conference];
  const newKey = `${conference}b`;

  copy.conferenceArrays[conference] = names.slice(0, half);
  copy.conferenceArrays[newKey] = second;
  copy.teamStats[newKey] = {};
  for (const name of second) {
    copy.teamStats[newKey][name] = statsOfConference[name];
    delete statsOfConference[name];
  }
  return copy;
}
