import { TODO_START, type TodoIssue } from "@/pipeline/schedule";

export const ISSUE_LABEL = "team-stats-job";
export const ISSUE_TITLE = "Team stats job needs attention";
export const TODO_LABEL = "admin-todo";
export const TODO_TITLE = "Admin to-do";
export const WORKFLOW_FILE = "team-stats.yml";

const TIMEOUT_MS = 30_000;

export interface GithubClient {
  findOpenIssue(): Promise<{ number: number; body: string } | null>;
  openIssue(body: string): Promise<void>;
  updateIssue(number: number, body: string): Promise<void>;
  comment(number: number, body: string): Promise<void>;
  closeIssue(number: number): Promise<void>;
  reopenIssue(number: number): Promise<void>;
  /** The owner's to-do issue, open or closed. */
  findTodo(): Promise<TodoIssue | null>;
  createTodo(body: string): Promise<void>;
  /** Restarts the 60 days after which GitHub switches an idle schedule off. */
  keepScheduleOn(): Promise<void>;
}

interface GithubClientOptions {
  token: string;
  /** "owner/name" */
  repository: string;
  fetch?: typeof fetch;
}

/** The parts of an issue we read. GitHub lists pull requests as issues too. */
interface IssueRow {
  number: number;
  body: string | null;
  state: "open" | "closed";
  pull_request?: unknown;
}

export function createGithubClient({ token, repository, fetch: fetchImpl = fetch }: GithubClientOptions): GithubClient {
  /** `what` completes "Failed to ...". A status in `allowed` counts as success. */
  async function send(what: string, method: string, path: string, body?: object, allowed?: number): Promise<Response> {
    const fail = (reason: string) => new Error(`Failed to ${what}: ${reason}`.replaceAll(token, "[redacted]"));
    let response: Response;
    try {
      response = await fetchImpl(`https://api.github.com/repos/${repository}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw fail(error instanceof Error ? error.message : String(error));
    }
    if (!response.ok && response.status !== allowed) {
      throw fail(`${response.status} ${await reasonOf(response)}`);
    }
    return response;
  }

  async function list(what: string, query: string): Promise<IssueRow[]> {
    const response = await send(what, "GET", `/issues?${query}`);
    // cast: GitHub's documented answer
    const rows = (await response.json()) as IssueRow[];
    return rows.filter((row) => !row.pull_request);
  }

  /** Creates the issue's label too, and assigns the issue to the owner. */
  async function create(
    what: string,
    label: { name: string; color: string; description: string },
    title: string,
    body: string,
  ): Promise<void> {
    // 422: the label exists.
    await send("create the label", "POST", "/labels", label, 422);
    const [owner] = repository.split("/");
    await send(what, "POST", "/issues", { title, body, labels: [label.name], assignees: [owner] });
  }

  return {
    async findOpenIssue() {
      const [issue] = await list("read the open issue", `state=open&labels=${ISSUE_LABEL}`);
      return issue ? { number: issue.number, body: issue.body ?? "" } : null;
    },
    async openIssue(body) {
      const label = { name: ISSUE_LABEL, color: "d93f0b", description: "Opened and closed by the team stats job" };
      await create("open an issue", label, ISSUE_TITLE, body);
    },
    async findTodo() {
      const issues = await list("read the to-do issue", `state=all&labels=${TODO_LABEL}&per_page=100`);
      const issue = issues.find(({ body }) => body?.includes(TODO_START)) ?? issues.at(0);
      return issue ? { number: issue.number, body: issue.body ?? "", open: issue.state === "open" } : null;
    },
    async createTodo(body) {
      const label = { name: TODO_LABEL, color: "0e8a16", description: "What is left to do by hand" };
      await create("create the to-do issue", label, TODO_TITLE, body);
    },
    async updateIssue(number, body) {
      await send(`update issue ${number}`, "PATCH", `/issues/${number}`, { body });
    },
    async comment(number, body) {
      await send(`comment on issue ${number}`, "POST", `/issues/${number}/comments`, { body });
    },
    async closeIssue(number) {
      await send(`close issue ${number}`, "PATCH", `/issues/${number}`, { state: "closed" });
    },
    async reopenIssue(number) {
      await send(`reopen issue ${number}`, "PATCH", `/issues/${number}`, { state: "open" });
    },
    async keepScheduleOn() {
      await send("keep the schedule switched on", "PUT", `/actions/workflows/${WORKFLOW_FILE}/enable`);
    },
  };
}

async function reasonOf(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "message" in body) return String(body.message);
  } catch {
    // Not JSON: the status text has to do.
  }
  return response.statusText;
}
