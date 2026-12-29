import type { StatChange, StoredChecks } from "@/models/teamRegistry";
import { section } from "./renderSyncReport";

/** The parts of a report that a snapshot's stored checks can rebuild later. */
export function checkSections(checks: StoredChecks): string[] {
  const { lines, leftOut, gamesNotFinal, rowsWithoutPossessions, biggestChanges } = checks;
  const missing = leftOut.map(({ game, teams, date, reason }) => `${date} ${teams}: ${reason} (game ${game})`);
  if (gamesNotFinal > 0) {
    missing.push(`${gamesNotFinal} more should have started, but CBBD doesn't list them as final`);
  }
  return [
    section(
      "Checks",
      lines.map(({ name, passed, detail }) => `${passed ? "passed" : "failed"}: ${name}: ${detail}`),
    ),
    missing.length > 0 ? section("Missing games", missing) : "## Missing games\n\nnone",
    rowsWithoutPossessions > 0 ? `Box scores without possessions: ${rowsWithoutPossessions}.` : "",
    section("Biggest changes since the last snapshot", biggestChanges.map(changeText)),
  ];
}

function changeText({ school, stat, from, to }: StatChange): string {
  const decimals = stat === "possessions" ? 1 : stat.endsWith("_rank") ? 0 : 3;
  return `${school}: ${stat} ${from.toFixed(decimals)} -> ${to.toFixed(decimals)}`;
}
