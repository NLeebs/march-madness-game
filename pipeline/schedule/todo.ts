import type { School } from "@/models/teamRegistry";

// The owner's to-do list, one GitHub issue. The job owns what is between the markers, and only that.
export const TODO_START = "<!-- admin-todo: start (the job rewrites this part) -->";
const TODO_END = "<!-- admin-todo: end -->";

/** The owner's own part, written once, when the job creates the issue. */
const FIRST_CHORES = `## My chores
- [ ] Create and test the alert rule for \`team-stats-job\` in Sentry (steps in PR #52)
- [ ] Renew the GitHub secret \`SUPABASE_ACCESS_TOKEN\` before it expires (within a year of November 2026; same permissions, see \`.claude/rules/database.md\`)
`;

export interface TodoIssue {
  number: number;
  body: string;
  open: boolean;
}

export type TodoAction =
  | { kind: "none" }
  | { kind: "create"; body: string }
  /** `comment` is set when a school is newly missing a logo: GitHub emails the owner about it. */
  | { kind: "update"; body: string; comment: string | null; reopen: boolean }
  | { kind: "broken"; reason: string };

export function missingLogos(schools: School[], logoSlugs: ReadonlySet<string>): School[] {
  return schools.filter(({ slug }) => !logoSlugs.has(slug));
}

/**
 * What the to-do issue should become. A listed school stays listed, ticked once its file is there:
 * the file decides that, not a click. A closed issue comes back only for a school it didn't list.
 */
export function decideTodo(issue: TodoIssue | null, schools: School[], logoSlugs: ReadonlySet<string>): TodoAction {
  const missing = missingLogos(schools, logoSlugs);
  if (!issue) return { kind: "create", body: `${jobPart(missing, logoSlugs)}\n\n${FIRST_CHORES}` };

  const { body, open } = issue;
  const start = body.indexOf(TODO_START);
  const end = body.indexOf(TODO_END);
  if (start === -1 || end < start || body.lastIndexOf(TODO_START) !== start || body.lastIndexOf(TODO_END) !== end) {
    return { kind: "broken", reason: "its text needs the job's start and end marker, once each and in that order" };
  }
  const stop = end + TODO_END.length;
  const current = body.slice(start, stop).replaceAll("\r\n", "\n");

  const listed = listedSchools(current);
  const nameOf = new Map(schools.map(({ slug, name }) => [slug, name]));
  const added = missing.filter(({ slug }) => !listed.has(slug));
  if (!open && added.length === 0) return { kind: "none" };

  const kept = [...listed].map(([slug, name]) => ({ slug, name: nameOf.get(slug) ?? name }));
  const next = jobPart([...kept, ...added], logoSlugs);
  if (next === current) return { kind: "none" };
  return {
    kind: "update",
    body: body.slice(0, start) + next + body.slice(stop),
    comment: added.length > 0 ? newlyMissing(added) : null,
    reopen: !open,
  };
}

const logoFile = (slug: string) => `\`public/team-logos/${slug}.png\``;

function jobPart(schools: School[], logoSlugs: ReadonlySet<string>): string {
  const lines = [...schools]
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(({ slug, name }) => `- [${logoSlugs.has(slug) ? "x" : " "}] ${name}: ${logoFile(slug)}`);
  const list =
    lines.length === 0
      ? ["Every school has its logo."]
      : [...lines, "", "Add a 250x250 PNG with a transparent background, under 20 KB, and merge it to main."];
  return [TODO_START, "## Team logos", ...list, TODO_END].join("\n");
}

/** Slug -> name of the schools in the job's part, also when the owner typed something around one. */
function listedSchools(part: string): Map<string, string> {
  const lines = part.matchAll(/^[ \t]*[-*] \[[ xX]\] (.+?): `public\/team-logos\/([a-z0-9-]+)\.png`/gm);
  return new Map([...lines].map(([, name, slug]) => [slug, name]));
}

function newlyMissing(schools: School[]): string {
  return ["Without a logo since today:", schools.map(({ slug, name }) => `- ${name}: ${logoFile(slug)}`).join("\n")].join("\n\n");
}
