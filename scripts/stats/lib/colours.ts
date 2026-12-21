import type { ConferenceMap } from "@/models/teamData";

/** `#rgb` -> `#rrggbb`, keeping each digit's case. Anything else (6-digit, null) is returned as is. */
export function expandHexColour(colour: string | null): string | null {
  if (colour === null || !/^#[0-9a-fA-F]{3}$/.test(colour)) return colour;
  const [r, g, b] = colour.slice(1);
  return `#${r}${r}${g}${g}${b}${b}`;
}

/** A copy of the map with both colours of every team expanded; the input is not changed. */
export function expandConferenceMapColours(map: ConferenceMap): ConferenceMap {
  const result: ConferenceMap = {};
  for (const [conference, teams] of Object.entries(map)) {
    result[conference] = {};
    for (const [name, stats] of Object.entries(teams)) {
      result[conference][name] = {
        ...stats,
        "primary-color": expandHexColour(stats["primary-color"]) ?? stats["primary-color"],
        "secondary-color": expandHexColour(stats["secondary-color"]),
      };
    }
  }
  return result;
}
