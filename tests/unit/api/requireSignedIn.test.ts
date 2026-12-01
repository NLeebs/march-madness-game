import { describe, it, expect, vi, beforeEach } from "vitest";
import { AppError, UnauthorizedError } from "@/utils/errorHandling";

const mockGetUser = vi.fn();
const mockCaptureException = vi.fn();

vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => mockCaptureException(...args),
}));

vi.mock("@/infrastructure/db/supabaseServer", () => ({
  createSupabaseServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));

import { requireSignedIn } from "@/utils/api/requireSignedIn";

async function rejection(): Promise<unknown> {
  try {
    await requireSignedIn();
  } catch (error) {
    return error;
  }
  throw new Error("requireSignedIn resolved");
}

function expectSignInRequired(error: unknown) {
  expect(error).toBeInstanceOf(UnauthorizedError);
  expect(error).toMatchObject({
    statusCode: 401,
    code: "SIGN_IN_REQUIRED",
    message: "Sign in to view the dashboards",
  });
}

function expectAuthUnavailable(error: unknown) {
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({ statusCode: 503, code: "AUTH_UNAVAILABLE" });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("requireSignedIn", () => {
  it("returns the user id when signed in", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    await expect(requireSignedIn()).resolves.toBe("user-1");
  });

  it("throws 401 SIGN_IN_REQUIRED when there is no user", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    expectSignInRequired(await rejection());
  });

  it.each([
    ["no session", 400],
    ["an expired or invalid token", 401],
    ["a deleted user", 403],
  ])("throws 401 without reporting for %s", async (_case, status) => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: { status, message: "auth error" },
    });

    expectSignInRequired(await rejection());
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it.each([
    ["rate limiting", 429],
    ["a proxy or WAF refusal", 404],
  ])("reports %s (a 4xx that is not logged out) and throws 503", async (_case, status) => {
    const authError = { status, message: "not a session answer" };
    mockGetUser.mockResolvedValue({ data: { user: null }, error: authError });

    expectAuthUnavailable(await rejection());
    expect(mockCaptureException).toHaveBeenCalledWith(authError, {
      tags: { source: "requireSignedIn" },
    });
  });

  it("reports an Auth outage and throws 503 AUTH_UNAVAILABLE", async () => {
    const authError = { status: 500, message: "down" };
    mockGetUser.mockResolvedValue({ data: { user: null }, error: authError });

    expectAuthUnavailable(await rejection());
    expect(mockCaptureException).toHaveBeenCalledWith(authError, {
      tags: { source: "requireSignedIn" },
    });
  });

  it("reports a thrown error and throws 503 AUTH_UNAVAILABLE", async () => {
    const networkError = new Error("network");
    mockGetUser.mockRejectedValue(networkError);

    expectAuthUnavailable(await rejection());
    expect(mockCaptureException).toHaveBeenCalledWith(networkError, {
      tags: { source: "requireSignedIn" },
    });
  });

  it("still throws 503 when Sentry itself throws", async () => {
    mockGetUser.mockRejectedValue(new Error("network"));
    mockCaptureException.mockImplementation(() => {
      throw new Error("sentry down");
    });

    expectAuthUnavailable(await rejection());
  });
});
