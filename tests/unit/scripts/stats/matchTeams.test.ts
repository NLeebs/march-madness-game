import { describe, it, expect } from "vitest";
import { matchTeams } from "@/scripts/stats/lib/matchTeams";
import { firebaseYear, supabaseTeam } from "./fixtures";

const allTeams = () => [
  supabaseTeam("Duke", "acc"),
  supabaseTeam("North Carolina", "acc"),
  supabaseTeam("Purdue", "bigTen"),
];

describe("matchTeams", () => {
  it("matches every team one to one", () => {
    const result = matchTeams(firebaseYear(), allTeams());
    expect(result.onlyInFirebase).toEqual([]);
    expect(result.onlyInSupabase).toEqual([]);
    expect(result.duplicates).toEqual([]);
    expect(result.matched).toHaveLength(3);
    const duke = result.matched.find((m) => m.name === "Duke")!;
    expect(duke.conferenceKey).toBe("acc");
    expect(duke.team.id).toBe("id-Duke");
    expect(duke.stats).toEqual(firebaseYear().acc.Duke);
  });

  it("lists a team only in Firebase", () => {
    const result = matchTeams(firebaseYear(), allTeams().slice(1));
    expect(result.onlyInFirebase).toEqual(["acc / Duke"]);
    expect(result.matched).toHaveLength(2);
  });

  it("lists a team only in Supabase", () => {
    const result = matchTeams(firebaseYear(), [...allTeams(), supabaseTeam("Gonzaga", "wcc")]);
    expect(result.onlyInSupabase).toEqual(["wcc / Gonzaga"]);
  });

  it("treats the same name under another conference as unmatched on both sides", () => {
    const teams = [supabaseTeam("Duke", "sec"), ...allTeams().slice(1)];
    const result = matchTeams(firebaseYear(), teams);
    expect(result.onlyInFirebase).toEqual(["acc / Duke"]);
    expect(result.onlyInSupabase).toEqual(["sec / Duke"]);
  });

  it("lists a team with no conference key as only in Supabase", () => {
    const result = matchTeams(firebaseYear(), [...allTeams(), supabaseTeam("Nowhere", null)]);
    expect(result.onlyInSupabase).toEqual(["(no conference) / Nowhere"]);
  });

  it("lists a duplicate Supabase row", () => {
    const teams = [...allTeams(), supabaseTeam("Duke", "acc", { id: "id-Duke-2" })];
    const result = matchTeams(firebaseYear(), teams);
    expect(result.duplicates).toEqual(["acc / Duke"]);
  });
});
