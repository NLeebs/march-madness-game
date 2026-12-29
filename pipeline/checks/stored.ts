import { z } from "zod";
import type { StoredChecks } from "@/models/teamRegistry";
import { usDay } from "@/pipeline/cli/seasonDay";
import type { CheckInput, CheckResult } from "./checkSnapshot";
import { STAT_NAMES } from "./limits";

const count = z.number().int().nonnegative();

export const storedChecksSchema: z.ZodType<StoredChecks> = z.object({
  version: z.literal(1),
  gamesCounted: count,
  gamesNotFinal: count,
  rowsWithoutPossessions: count,
  leftOut: z.array(z.object({ game: z.number(), teams: z.string(), date: z.string(), reason: z.string() })),
  holds: z.array(z.string()),
  lines: z.array(z.object({ name: z.string(), passed: z.boolean(), detail: z.string() })),
  biggestChanges: z.array(
    z.object({ school: z.string(), stat: z.enum(STAT_NAMES), from: z.number(), to: z.number() }),
  ),
});

/** Null for a snapshot without our details: 2023-2026 store other JSON there. */
export function readStoredChecks(value: unknown): StoredChecks | null {
  const parsed = storedChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What a snapshot keeps of its checks, so its report can be printed later. */
export function storedChecks(
  built: CheckInput["built"],
  { holds, lines, biggestChanges }: CheckResult,
  schools: Map<number, string>,
): StoredChecks {
  const nameOf = (id: number) => schools.get(id) ?? `CBBD team ${id}`;
  return {
    version: 1,
    gamesCounted: built.gamesCounted,
    gamesNotFinal: built.gamesNotFinal,
    rowsWithoutPossessions: built.rowsWithoutPossessions,
    leftOut: built.leftOut.map(({ id, startDate, homeTeamId, awayTeamId, reason }) => ({
      game: id,
      teams: `${nameOf(awayTeamId)} at ${nameOf(homeTeamId)}`,
      date: usDay(startDate),
      reason,
    })),
    holds,
    lines,
    biggestChanges,
  };
}
