// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGithubClient } from "@/pipeline/sources/github";

const TOKEN = "ghs_secret";
const API = "https://api.github.com/repos/owner/repo";

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const fetchMock = vi.fn<typeof fetch>();
const client = createGithubClient({ token: TOKEN, repository: "owner/repo", fetch: fetchMock });

/** Method, URL and JSON body of every request. */
const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    method: init?.method,
    url: String(url),
    body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
  }));

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => answer(200, {}));
});

describe("findOpenIssue", () => {
  it("reads the open issue with our label", async () => {
    fetchMock.mockResolvedValue(answer(200, [{ number: 7, body: "text" }]));

    expect(await client.findOpenIssue()).toEqual({ number: 7, body: "text" });

    expect(requests()).toEqual([
      { method: "GET", url: `${API}/issues?state=open&labels=team-stats-job`, body: undefined },
    ]);
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("accept")).toBe("application/vnd.github+json");
  });

  it("ignores pull requests, which GitHub lists as issues", async () => {
    fetchMock.mockResolvedValue(answer(200, [{ number: 8, body: "pr", pull_request: {} }, { number: 7, body: null }]));

    expect(await client.findOpenIssue()).toEqual({ number: 7, body: "" });
  });

  it("is null without one", async () => {
    fetchMock.mockResolvedValue(answer(200, []));

    expect(await client.findOpenIssue()).toBeNull();
  });
});

describe("openIssue", () => {
  const CREATE = {
    method: "POST",
    url: `${API}/issues`,
    body: {
      title: "Team stats job needs attention",
      body: "text",
      labels: ["team-stats-job"],
      assignees: ["owner"],
    },
  };

  it("creates the label, then the issue, assigned to the owner", async () => {
    await client.openIssue("text");

    expect(requests()).toEqual([
      { method: "POST", url: `${API}/labels`, body: expect.objectContaining({ name: "team-stats-job" }) },
      CREATE,
    ]);
  });

  it("goes on when the label exists", async () => {
    fetchMock.mockResolvedValueOnce(answer(422, { message: "Validation Failed", errors: [{ code: "already_exists" }] }));

    await client.openIssue("text");

    expect(requests()[1]).toEqual(CREATE);
  });

  it("stops when the label can't be made for another reason", async () => {
    fetchMock.mockResolvedValueOnce(answer(403, { message: "Resource not accessible" }));

    await expect(client.openIssue("text")).rejects.toThrow("Failed to create the label: 403 Resource not accessible");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("findTodo", () => {
  const MARKED = "<!-- admin-todo: start (the job rewrites this part) -->\n...";

  it("reads the to-do issue, open or closed", async () => {
    fetchMock.mockResolvedValue(answer(200, [{ number: 9, body: MARKED, state: "closed" }]));

    expect(await client.findTodo()).toEqual({ number: 9, body: MARKED, open: false });

    expect(requests()).toEqual([
      { method: "GET", url: `${API}/issues?state=all&labels=admin-todo&per_page=100`, body: undefined },
    ]);
  });

  it("prefers the one with the job's part, and never takes a pull request", async () => {
    fetchMock.mockResolvedValue(
      answer(200, [
        { number: 12, body: MARKED, state: "open", pull_request: {} },
        { number: 11, body: null, state: "open" },
        { number: 9, body: MARKED, state: "open" },
      ]),
    );

    expect(await client.findTodo()).toEqual({ number: 9, body: MARKED, open: true });
  });

  it("else takes the first, so that no second one is created", async () => {
    fetchMock.mockResolvedValue(answer(200, [{ number: 11, body: null, state: "open" }]));

    expect(await client.findTodo()).toEqual({ number: 11, body: "", open: true });
  });

  it("is null without one", async () => {
    fetchMock.mockResolvedValue(answer(200, []));

    expect(await client.findTodo()).toBeNull();
  });
});

it("createTodo creates the label, which may exist, then the issue, assigned to the owner", async () => {
  fetchMock.mockResolvedValueOnce(answer(422, { message: "Validation Failed" }));

  await client.createTodo("text");

  expect(requests()).toEqual([
    { method: "POST", url: `${API}/labels`, body: expect.objectContaining({ name: "admin-todo" }) },
    {
      method: "POST",
      url: `${API}/issues`,
      body: { title: "Admin to-do", body: "text", labels: ["admin-todo"], assignees: ["owner"] },
    },
  ]);
});

it.each<[string, () => Promise<void>, string, string, unknown]>([
  ["updateIssue", () => client.updateIssue(7, "new"), "PATCH", "/issues/7", { body: "new" }],
  ["closeIssue", () => client.closeIssue(7), "PATCH", "/issues/7", { state: "closed" }],
  ["reopenIssue", () => client.reopenIssue(7), "PATCH", "/issues/7", { state: "open" }],
  ["comment", () => client.comment(7, "hi"), "POST", "/issues/7/comments", { body: "hi" }],
  ["keepScheduleOn", () => client.keepScheduleOn(), "PUT", "/actions/workflows/team-stats.yml/enable", undefined],
])("%s sends one request", async (_name, call, method, path, body) => {
  // The enable call answers 204 without a body.
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

  await call();

  expect(requests()).toEqual([{ method, url: `${API}${path}`, body }]);
  expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
});

describe("a failure", () => {
  it("says what failed and why, without the token", async () => {
    fetchMock.mockResolvedValue(answer(401, { message: `Bad credentials ${TOKEN}` }));

    const error = await client.updateIssue(7, "new").catch((caught: Error) => caught.message);

    expect(error).toBe("Failed to update issue 7: 401 Bad credentials [redacted]");
  });

  it("copes with an answer that isn't JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>", { status: 502, statusText: "Bad Gateway" }));

    await expect(client.findOpenIssue()).rejects.toThrow("Failed to read the open issue: 502 Bad Gateway");
  });

  it("names what failed when GitHub can't be reached", async () => {
    fetchMock.mockRejectedValue(new Error("connect ETIMEDOUT"));

    await expect(client.closeIssue(7)).rejects.toThrow("Failed to close issue 7: connect ETIMEDOUT");
  });
});
