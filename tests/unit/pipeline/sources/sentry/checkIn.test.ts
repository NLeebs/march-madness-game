// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MONITOR_CRON, sendCheckIn } from "@/pipeline/sources/sentry";

const DSN = "https://pub@o1.ingest.sentry.io/42";
const fakeFetch = (answer: () => Promise<Response>) => vi.fn<typeof fetch>(answer);

describe("sendCheckIn", () => {
  it("says the job ran, with the settings of its monitor", async () => {
    const fetchMock = fakeFetch(async () => new Response(null, { status: 202 }));

    expect(await sendCheckIn(DSN, fetchMock)).toBeNull();

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://o1.ingest.sentry.io/api/42/cron/team-stats-job/pub/");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({
      status: "ok",
      monitor_config: {
        schedule: { type: "crontab", value: "17 11 * * *" },
        timezone: "UTC",
        checkin_margin: 720,
        max_runtime: 30,
        failure_issue_threshold: 2,
        recovery_threshold: 1,
      },
    });
    expect(MONITOR_CRON).toBe("17 11 * * *");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([undefined, ""])("asks for the DSN when it is %j", async (dsn) => {
    const fetchMock = fakeFetch(async () => new Response(null));

    expect(await sendCheckIn(dsn, fetchMock)).toBe("SENTRY_DSN is not set");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["not a url", "https://o1.ingest.sentry.io/42", "https://pub@o1.ingest.sentry.io/"])(
    "refuses the DSN %j",
    async (dsn) => {
      const fetchMock = fakeFetch(async () => new Response(null));

      expect(await sendCheckIn(dsn, fetchMock)).toBe("SENTRY_DSN is not a Sentry DSN");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("returns what went wrong instead of throwing", async () => {
    expect(await sendCheckIn(DSN, fakeFetch(async () => new Response("no such project", { status: 404 })))).toBe(
      "Sentry answered 404: no such project",
    );
    expect(
      await sendCheckIn(
        DSN,
        fakeFetch(async () => {
          throw new Error("fetch failed");
        }),
      ),
    ).toBe("Sentry can't be reached: fetch failed");
  });
});
