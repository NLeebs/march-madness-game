import { describe, expect, it, vi } from "vitest";
import {
  handleApiError,
  isRateLimitError,
  RateLimitError,
  ValidationError,
} from "@/utils/errorHandling";

describe("RateLimitError", () => {
  it("carries status 429, code, retry seconds and window", () => {
    const error = new RateLimitError(30, "minute");
    expect(error.statusCode).toBe(429);
    expect(error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(error.name).toBe("RateLimitError");
    expect(error.retryAfterSeconds).toBe(30);
    expect(error.window).toBe("minute");
    expect(error.message).toBe("Too many requests, please try again later");
    expect(isRateLimitError(error)).toBe(true);
    expect(isRateLimitError(new Error("x"))).toBe(false);
  });
});

describe("handleApiError with a RateLimitError", () => {
  it("answers 429 with Retry-After and details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = handleApiError(new RateLimitError(30, "minute"), "/api/x");
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
    const body = await response.json();
    expect(body.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(body.error.details).toEqual({ retryAfterSeconds: 30, window: "minute" });
  });

  it("sets no Retry-After header for other errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = handleApiError(new ValidationError("bad"));
    expect(response.headers.get("Retry-After")).toBeNull();
  });
});
