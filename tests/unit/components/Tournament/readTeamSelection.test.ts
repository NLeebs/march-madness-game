import { describe, it, expect } from "vitest";
import { readTeamSelection } from "@/src/components/Tournament/TournamentMatchup";

function teamButton(data: Record<string, string>): HTMLButtonElement {
  const button = document.createElement("button");
  Object.assign(button.dataset, data);
  return button;
}

// A pick is read from the clicked button and its opponent; a button missing its
// data gives no pick (the click handler reports it instead of throwing uncaught).
describe("readTeamSelection", () => {
  it("reads the team, seed and opponent from the buttons", () => {
    const team = teamButton({ team: "Duke", seed: "1" });
    const opponent = teamButton({ team: "Norfolk State", seed: "16" });
    expect(readTeamSelection(team, opponent)).toEqual({
      team: "Duke",
      seed: "1",
      opponent: "Norfolk State",
    });
  });

  it("is null when the clicked button has no seed", () => {
    const team = teamButton({ team: "Duke" });
    const opponent = teamButton({ team: "Norfolk State", seed: "16" });
    expect(readTeamSelection(team, opponent)).toBeNull();
  });

  it("is null when the clicked button has no team", () => {
    const team = teamButton({ seed: "1" });
    const opponent = teamButton({ team: "Norfolk State", seed: "16" });
    expect(readTeamSelection(team, opponent)).toBeNull();
  });

  it("is null when the opponent button has no team", () => {
    const team = teamButton({ team: "Duke", seed: "1" });
    const opponent = teamButton({ seed: "16" });
    expect(readTeamSelection(team, opponent)).toBeNull();
  });
});
