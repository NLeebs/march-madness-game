import { describe, it, expect } from "vitest";
import {
  createServerTiming,
  noServerTiming,
  withServerTiming,
} from "@/utils/api/serverTiming";

function fakeClock(start = 0) {
  let t = start;
  return {
    now: () => t,
    set: (value: number) => {
      t = value;
    },
  };
}

describe("createServerTiming", () => {
  it("lists phases in start order with one decimal, then total", async () => {
    const clock = fakeClock();
    const timing = createServerTiming(clock.now);
    await timing.time("stats", () => clock.set(812.44));
    await timing.time("sim", () => clock.set(907.5));
    expect(timing.header()).toBe("stats;dur=812.4, sim;dur=95.1, total;dur=907.5");
  });

  it("orders overlapping phases by start, not finish", async () => {
    const clock = fakeClock();
    const timing = createServerTiming(clock.now);
    let finishRules: () => void = () => {};
    const rules = timing.time(
      "rules",
      () => new Promise<void>((resolve) => (finishRules = resolve))
    );
    await timing.time("stats", () => clock.set(5));
    clock.set(9);
    finishRules();
    await rules;
    expect(timing.header()).toBe("rules;dur=9.0, stats;dur=5.0, total;dur=9.0");
  });

  it("records a phase that throws and rethrows the same error", async () => {
    const timing = createServerTiming();
    const err = new Error("boom");
    await expect(
      timing.time("sim", () => {
        throw err;
      })
    ).rejects.toBe(err);
    expect(timing.header()).toMatch(/^sim;dur=\d+\.\d, total;dur=\d+\.\d$/);
  });

  it("returns fn's value, sync or async", async () => {
    const timing = createServerTiming();
    expect(await timing.time("year", () => 7)).toBe(7);
    expect(await timing.time("stats", async () => "x")).toBe("x");
  });

  it("leaves out a phase still running", async () => {
    const timing = createServerTiming();
    void timing.time("save", () => new Promise(() => {}));
    expect(timing.header()).toMatch(/^total;dur=\d+\.\d$/);
  });
});

describe("noServerTiming", () => {
  it("runs fn and has an empty header", async () => {
    expect(await noServerTiming.time("sim", () => 3)).toBe(3);
    expect(noServerTiming.header()).toBe("");
  });
});

describe("withServerTiming", () => {
  it("sets the header and returns the same response", () => {
    const response = new Response(null);
    const result = withServerTiming(response, createServerTiming());
    expect(result).toBe(response);
    expect(response.headers.get("Server-Timing")).toMatch(/^total;dur=\d+\.\d$/);
  });
});
