import type { ConferenceMap } from "@/models/teamData";
import { expandConferenceMapColours } from "./colours";

export interface ParityResult {
  equal: boolean;
  /** Every difference found. */
  total: number;
  /** The first `limit` differences, as "conference / team / field: firebase vs supabase". */
  differences: string[];
}

type Leaf = string | number | boolean | null;

/** Leaf values of a team by dotted path ("stats-offensive.three-point-percentage"). */
function leaves(value: unknown, prefix = "", out = new Map<string, Leaf>()): Map<string, Leaf> {
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) leaves(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out.set(prefix, value as Leaf); // cast: TeamStats leaves are only strings, numbers and null
  }
  return out;
}

function same(a: Leaf | undefined, b: Leaf | undefined): boolean {
  return typeof a === "number" && typeof b === "number" ? Object.is(a, b) : a === b;
}

function show(value: Leaf | undefined): string {
  return value === undefined ? "(missing)" : JSON.stringify(value);
}

/**
 * Compares a raw Firebase year (its 3-digit colours are expanded here) with the map built
 * from Supabase. Key order is ignored; numbers compare exactly.
 */
export function compareConferenceMaps(firebase: ConferenceMap, supabase: ConferenceMap, limit = 20): ParityResult {
  const expected = expandConferenceMapColours(firebase);
  const all: string[] = [];
  const conferences = new Set([...Object.keys(expected), ...Object.keys(supabase)]);
  for (const conference of conferences) {
    const fTeams = expected[conference];
    const sTeams = supabase[conference];
    if (!sTeams) {
      all.push(`${conference}: missing in supabase`);
      continue;
    }
    if (!fTeams) {
      all.push(`${conference}: missing in firebase`);
      continue;
    }
    for (const team of new Set([...Object.keys(fTeams), ...Object.keys(sTeams)])) {
      if (!sTeams[team]) {
        all.push(`${conference} / ${team}: missing in supabase`);
        continue;
      }
      if (!fTeams[team]) {
        all.push(`${conference} / ${team}: missing in firebase`);
        continue;
      }
      const f = leaves(fTeams[team]);
      const s = leaves(sTeams[team]);
      for (const path of new Set([...f.keys(), ...s.keys()])) {
        if (!same(f.get(path), s.get(path))) {
          all.push(`${conference} / ${team} / ${path}: ${show(f.get(path))} vs ${show(s.get(path))}`);
        }
      }
    }
  }
  return { equal: all.length === 0, total: all.length, differences: all.slice(0, limit) };
}
