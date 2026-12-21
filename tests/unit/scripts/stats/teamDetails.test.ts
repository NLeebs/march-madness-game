import { describe, it, expect } from "vitest";
import { diffTeamDetails } from "@/scripts/stats/lib/teamDetails";
import { firebaseTeam, matched } from "./fixtures";

const upToDate = {
  mascot: "Duke Mascot",
  primary_color: "#001A57",
  secondary_color: "#ffffff",
};

describe("diffTeamDetails", () => {
  it("returns nothing when every team already has its details", () => {
    expect(diffTeamDetails([matched("acc", firebaseTeam("Duke"), upToDate)])).toEqual([]);
  });

  it("treats a 3-digit Firebase colour as equal to its expanded value in Supabase", () => {
    const stats = firebaseTeam("Duke", { "primary-color": "#000", "secondary-color": "#fFf" });
    const team = { ...upToDate, primary_color: "#000000", secondary_color: "#ffFFff" };
    expect(diffTeamDetails([matched("acc", stats, team)])).toEqual([]);
  });

  it("returns a changed team with its other columns unchanged", () => {
    const m = matched("acc", firebaseTeam("Duke"), { ...upToDate, mascot: "Old Mascot" });
    expect(diffTeamDetails([m])).toEqual([
      {
        id: "id-Duke",
        name: "Duke",
        year_id: "year-2026",
        conference_id: "conf-acc",
        team_logo: "https://logo/Duke.png",
        program_id: "prog-Duke",
        mascot: "Duke Mascot",
        primary_color: "#001A57",
        secondary_color: "#ffffff",
      },
    ]);
  });

  it("fills empty details and keeps a null secondary colour null", () => {
    const m = matched("bigTen", firebaseTeam("Purdue", { "secondary-color": null }));
    const [row] = diffTeamDetails([m]);
    expect(row.mascot).toBe("Purdue Mascot");
    expect(row.secondary_color).toBeNull();
  });

  it("returns a team whose Supabase secondary colour should become null", () => {
    const m = matched("bigTen", firebaseTeam("Purdue", { "secondary-color": null }), {
      mascot: "Purdue Mascot",
      primary_color: "#001A57",
      secondary_color: "#123456",
    });
    expect(diffTeamDetails([m])).toHaveLength(1);
  });
});
