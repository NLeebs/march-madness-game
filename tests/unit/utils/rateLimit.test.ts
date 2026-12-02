import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { RateLimitError } from "@/utils/errorHandling";

const mockCheck = vi.fn();
const mockCapture = vi.fn();

vi.mock("@/infrastructure/db/RateLimitRepository", () => ({
  RateLimitRepository: class {
    check(...args: unknown[]) {
      return mockCheck(...args);
    }
  },
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => mockCapture(...args),
}));

import {
  clientIp,
  normaliseIp,
  rateLimitKey,
  enforceRateLimit,
  resetRateLimitReportsForTests,
} from "@/utils/api/rateLimit";

function req(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost:3000/api/x", {
    method: "POST",
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GAME_SIGNING_SECRET", "s".repeat(40));
  resetRateLimitReportsForTests();
  mockCheck.mockResolvedValue({ deniedKey: null, retryAfterSeconds: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("clientIp", () => {
  it("uses the first x-forwarded-for entry", () => {
    expect(clientIp(req({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" }))).toBe(
      "203.0.113.5",
    );
  });

  it("falls back to unknown", () => {
    expect(clientIp(req())).toBe("unknown");
  });
});

describe("normaliseIp", () => {
  it("leaves IPv4 unchanged", () => {
    expect(normaliseIp("203.0.113.5")).toBe("203.0.113.5");
  });

  it("unwraps IPv4-mapped IPv6", () => {
    expect(normaliseIp("::ffff:203.0.113.5")).toBe("203.0.113.5");
  });

  it("reduces IPv6 to its /64", () => {
    expect(normaliseIp("2001:db8:0:1:aaaa::1")).toBe("2001:db8:0:1::/64");
    expect(normaliseIp("2001:0db8:0000:0001:ffff:ffff:ffff:ffff")).toBe(
      "2001:db8:0:1::/64",
    );
  });

  it("strips brackets and zone ids", () => {
    expect(normaliseIp("[2001:db8::1]")).toBe("2001:db8:0:0::/64");
    expect(normaliseIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  it("returns unparsable input unchanged", () => {
    expect(normaliseIp("not-an-ip")).toBe("not-an-ip");
  });
});

describe("rateLimitKey", () => {
  it("is the same for one /64", () => {
    expect(rateLimitKey("season", "minute", "2001:db8:0:1::1")).toBe(
      rateLimitKey("season", "minute", "2001:db8:0:1:ffff::2"),
    );
  });

  it("differs for different IPv4 addresses", () => {
    expect(rateLimitKey("season", "minute", "203.0.113.5")).not.toBe(
      rateLimitKey("season", "minute", "203.0.113.6"),
    );
  });

  it("never contains the IP", () => {
    expect(rateLimitKey("season", "day", "203.0.113.5")).not.toContain(
      "203.0.113.5",
    );
  });

  it("has a fixed global key", () => {
    expect(rateLimitKey("tournament", "global", "203.0.113.5")).toBe(
      "tournament:global:day",
    );
  });
});

describe("enforceRateLimit", () => {
  const ip = "203.0.113.5";

  it("sends the tournament checks in order", async () => {
    await enforceRateLimit(req({ "x-forwarded-for": ip }), "tournament");
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(mockCheck).toHaveBeenCalledWith([
      {
        key: rateLimitKey("tournament", "minute", ip),
        windowSeconds: 60,
        limit: 10,
      },
      {
        key: rateLimitKey("tournament", "day", ip),
        windowSeconds: 86400,
        limit: 200,
      },
      { key: "tournament:global:day", windowSeconds: 86400, limit: 500 },
    ]);
  });

  it("sends the season checks in order", async () => {
    await enforceRateLimit(req({ "x-forwarded-for": ip }), "season");
    expect(mockCheck).toHaveBeenCalledWith([
      {
        key: rateLimitKey("season", "minute", ip),
        windowSeconds: 60,
        limit: 20,
      },
      {
        key: rateLimitKey("season", "day", ip),
        windowSeconds: 86400,
        limit: 500,
      },
    ]);
  });

  it("throws RateLimitError for a denied minute window", async () => {
    mockCheck.mockResolvedValue({
      deniedKey: rateLimitKey("tournament", "minute", ip),
      retryAfterSeconds: 17,
    });
    const error = await enforceRateLimit(
      req({ "x-forwarded-for": ip }),
      "tournament",
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).window).toBe("minute");
    expect((error as RateLimitError).retryAfterSeconds).toBe(17);
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("uses the window length when the repository gives no retry time", async () => {
    mockCheck.mockResolvedValue({
      deniedKey: rateLimitKey("tournament", "day", ip),
      retryAfterSeconds: null,
    });
    const error = await enforceRateLimit(
      req({ "x-forwarded-for": ip }),
      "tournament",
    ).catch((e: unknown) => e);
    expect((error as RateLimitError).window).toBe("day");
    expect((error as RateLimitError).retryAfterSeconds).toBe(86400);
  });

  it("reports and throws for the global cap", async () => {
    mockCheck.mockResolvedValue({
      deniedKey: "tournament:global:day",
      retryAfterSeconds: 500,
    });
    const error = await enforceRateLimit(
      req({ "x-forwarded-for": ip }),
      "tournament",
    ).catch((e: unknown) => e);
    expect((error as RateLimitError).window).toBe("global");
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture.mock.calls[0]![1]).toEqual({
      tags: { source: "rate-limit", kind: "global-cap" },
    });
  });

  it("fails open when the repository throws, reporting at most every 5 minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    mockCheck.mockRejectedValue(new Error("Failed to check rate limit: x"));
    const r = req({ "x-forwarded-for": ip });

    await expect(enforceRateLimit(r, "season")).resolves.toBeUndefined();
    await expect(enforceRateLimit(r, "season")).resolves.toBeUndefined();
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture.mock.calls[0]![1]).toEqual({
      tags: { source: "rate-limit", kind: "limiter-failed" },
    });

    vi.setSystemTime(new Date("2026-01-01T00:05:01Z"));
    await enforceRateLimit(r, "season");
    expect(mockCapture).toHaveBeenCalledTimes(2);
  });

  it("fails open when the signing secret is missing", async () => {
    vi.stubEnv("GAME_SIGNING_SECRET", "");
    await expect(
      enforceRateLimit(req({ "x-forwarded-for": ip }), "season"),
    ).resolves.toBeUndefined();
    expect(mockCheck).not.toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture.mock.calls[0]![1]).toEqual({
      tags: { source: "rate-limit", kind: "limiter-failed" },
    });
  });
});
