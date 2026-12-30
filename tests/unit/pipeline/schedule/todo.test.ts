import { describe, expect, it } from "vitest";
import type { School } from "@/models/teamRegistry";
import { decideTodo, missingLogos, type TodoAction, type TodoIssue } from "@/pipeline/schedule";

const START = "<!-- admin-todo: start (the job rewrites this part) -->";
const END = "<!-- admin-todo: end -->";
const HINT = "Add a 250x250 PNG with a transparent background, under 20 KB, and merge it to main.";
const CHORES = [
  "## My chores",
  "- [ ] Create and test the alert rule for `team-stats-job` in Sentry (steps in PR #52)",
  "- [ ] Renew the GitHub secret `SUPABASE_ACCESS_TOKEN` before it expires (within a year of November 2026; same permissions, see `.claude/rules/database.md`)",
].join("\n");

const DUKE = { slug: "duke", name: "Duke" };
const SAN_JOSE = { slug: "san-jos-state", name: "San José State" };
const LE_MOYNE = { slug: "le-moyne", name: "Le Moyne" };
const SCHOOLS: School[] = [DUKE, LE_MOYNE, SAN_JOSE];
const slugs = (...values: string[]) => new Set(values);

const line = ({ slug, name }: School, tick = " ") => `- [${tick}] ${name}: \`public/team-logos/${slug}.png\``;
const jobPart = (...lines: string[]) => [START, "## Team logos", ...lines, "", HINT, END].join("\n");
const issue = (body: string, open = true): TodoIssue => ({ number: 9, body, open });
const bodyOf = (action: TodoAction) => {
  if (action.kind !== "create" && action.kind !== "update") throw new Error(`no body in "${action.kind}"`);
  return action.body;
};

/** The issue of a morning on which Le Moyne and San José State have no logo. */
const LISTED = `${jobPart(line(LE_MOYNE), line(SAN_JOSE))}\n\n${CHORES}\n`;

it("a school is missing its logo when its slug has no file", () => {
  expect(missingLogos(SCHOOLS, slugs("duke", "Le-Moyne"))).toEqual([LE_MOYNE, SAN_JOSE]);
});

describe("without an issue", () => {
  it("creates one with the missing logos and the owner's chores", () => {
    // Exactly the file name to use: a letter outside a-z is lost in a slug.
    expect(decideTodo(null, SCHOOLS, slugs("duke", "le-moyne"))).toEqual({
      kind: "create",
      body: `${jobPart("- [ ] San José State: `public/team-logos/san-jos-state.png`")}\n\n${CHORES}\n`,
    });
  });

  it("creates it also when every school has its logo", () => {
    const body = bodyOf(decideTodo(null, [DUKE], slugs("duke")));

    expect(body).toBe([START, "## Team logos", "Every school has its logo.", END, "", CHORES, ""].join("\n"));
  });
});

describe("with an open issue", () => {
  it.each([
    ["as the job wrote it", LISTED],
    ["with the line ends a browser saves", LISTED.replaceAll("\n", "\r\n")],
  ])("does nothing when nothing changed: %s", (_case, body) => {
    expect(decideTodo(issue(body), SCHOOLS, slugs("duke"))).toEqual({ kind: "none" });
  });

  it("does nothing again after its own update", () => {
    for (const present of [slugs(), slugs("duke"), slugs("duke", "le-moyne", "san-jos-state")]) {
      const body = bodyOf(decideTodo(null, SCHOOLS, present));
      expect(decideTodo(issue(body), SCHOOLS, present)).toEqual({ kind: "none" });
    }
  });

  it("adds a newly missing school, sorted, with one comment that names it and its file", () => {
    const action = decideTodo(issue(LISTED), SCHOOLS, slugs());

    expect(action).toMatchObject({ kind: "update", reopen: false });
    expect(bodyOf(action)).toBe(LISTED.replace(line(LE_MOYNE), `${line(DUKE)}\n${line(LE_MOYNE)}`));
    const { comment } = action as { comment: string };
    expect(comment).toContain("Duke");
    expect(comment).toContain("public/team-logos/duke.png");
    expect(comment).not.toContain("Le Moyne");
  });

  it("puts two newly missing schools in one comment", () => {
    const empty = bodyOf(decideTodo(null, [DUKE], slugs("duke")));

    const action = decideTodo(issue(empty), SCHOOLS, slugs("duke"));

    expect(action).toMatchObject({ kind: "update", body: LISTED });
    expect((action as { comment: string }).comment).toMatch(/Le Moyne[^]*San José State/);
  });

  it("ticks a school whose file is there now, and keeps it, without a comment", () => {
    expect(decideTodo(issue(LISTED), SCHOOLS, slugs("duke", "le-moyne"))).toEqual({
      kind: "update",
      body: LISTED.replace(line(LE_MOYNE), line(LE_MOYNE, "x")),
      comment: null,
      reopen: false,
    });
  });

  it("keeps a listed school that has no team this season, under its old name", () => {
    expect(bodyOf(decideTodo(issue(LISTED), [DUKE, SAN_JOSE], slugs("duke", "le-moyne")))).toContain(
      line(LE_MOYNE, "x"),
    );
  });

  it("uses a listed school's new name", () => {
    const renamed = { ...LE_MOYNE, name: "LeMoyne" };

    expect(decideTodo(issue(LISTED), [renamed, SAN_JOSE], slugs())).toMatchObject({
      kind: "update",
      body: LISTED.replace("Le Moyne", "LeMoyne"),
      comment: null,
    });
  });

  it.each([
    ["ticked a school without a file", line(LE_MOYNE, "x")],
    ["ticked it with a capital", line(LE_MOYNE, "X")],
    ["typed inside the job's part", `${line(LE_MOYNE)}\nask the designer`],
    ["typed behind a school", `${line(LE_MOYNE)} asked the designer`],
    ["indented a school", `  ${line(LE_MOYNE)}`],
  ])("puts its own part right, silently, when the owner %s", (_case, edited) => {
    const body = LISTED.replace(line(LE_MOYNE), edited).replaceAll("\n", "\r\n");

    const action = decideTodo(issue(body), SCHOOLS, slugs("duke"));

    expect(action).toMatchObject({ kind: "update", comment: null, reopen: false });
    expect(bodyOf(action).replaceAll("\r\n", "\n")).toBe(LISTED);
  });

  it("keeps a ticked school the owner typed a note behind", () => {
    const ticked = LISTED.replace(line(LE_MOYNE), line(LE_MOYNE, "x"));
    const body = ticked.replace(line(LE_MOYNE, "x"), `${line(LE_MOYNE, "x")} thanks!`);

    expect(decideTodo(issue(body), SCHOOLS, slugs("duke", "le-moyne"))).toMatchObject({
      kind: "update",
      body: ticked,
      comment: null,
    });
  });

  it("leaves everything outside its part exactly as the owner wrote it", () => {
    const before = "Hi 👋\r\n\r\n";
    const after = `\r\n\r\n## Mine  \r\n- [x] $& $1 done 🎉\r\n${line(DUKE)}\r\n\ttabs\n`;

    const action = decideTodo(issue(before + jobPart(line(LE_MOYNE)) + after), SCHOOLS, slugs("duke"));

    expect(bodyOf(action)).toBe(before + jobPart(line(LE_MOYNE), line(SAN_JOSE)) + after);
  });

  it.each([
    ["no start", LISTED.replace(START, "")],
    ["no end", LISTED.replace(END, "")],
    ["neither", "just my notes"],
    ["two starts", `${START}\n${LISTED}`],
    ["two ends", `${LISTED}${END}`],
    ["the end first", `${END}\n${START}`],
  ])("changes nothing when its markers are broken: %s", (_case, body) => {
    expect(decideTodo(issue(body), SCHOOLS, slugs())).toEqual({
      kind: "broken",
      reason: expect.stringContaining("marker"),
    });
  });
});

describe("with an issue the owner closed", () => {
  it.each([
    ["nothing changed", LISTED, slugs("duke")],
    ["a logo was added", LISTED, slugs("duke", "le-moyne")],
    ["a note was typed behind a school", LISTED.replace(line(LE_MOYNE), `${line(LE_MOYNE)} later`), slugs("duke")],
    ["a school was ticked by hand", LISTED.replace(line(LE_MOYNE), line(LE_MOYNE, "x")), slugs("duke")],
  ])("leaves it closed when %s", (_case, body, present) => {
    expect(decideTodo(issue(body, false), SCHOOLS, present)).toEqual({ kind: "none" });
  });

  it("reopens it for a school that wasn't listed before", () => {
    expect(decideTodo(issue(LISTED, false), SCHOOLS, slugs())).toMatchObject({
      kind: "update",
      reopen: true,
      comment: expect.stringContaining("Duke"),
    });
  });
});
