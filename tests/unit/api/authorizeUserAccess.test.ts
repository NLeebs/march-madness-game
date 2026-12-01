import { describe, it, expect, vi, beforeEach } from "vitest";
import { AppError, ForbiddenError, UnauthorizedError } from "@/utils/errorHandling";

const mockGetUser = vi.fn();
const mockCaptureException = vi.fn();

vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => mockCaptureException(...args),
}));

vi.mock("@/infrastructure/db/supabaseServer", () => ({
  createSupabaseServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));

import { authorizeUserAccess } from "@/utils/api/authorizeUserAccess";

async function rejection(userId = "user-1"): Promise<unknown> {
  try {
    await authorizeUserAccess(userId);
  } catch (error) {
    return error;
  }
  throw new Error("authorizeUserAccess resolved");
}

function expectUnauthorized(error: unknown) {
  expect(error).toBeInstanceOf(UnauthorizedError);
  expect(error).toMatchObject({ statusCode: 401, code: "UNAUTHORIZED_USER_ACCESS" });
}

function expectAuthUnavailable(error: unknown) {
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({ statusCode: 503, code: "AUTH_UNAVAILABLE" });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("authorizeUserAccess", () => {
  it("allows the signed-in user's own data", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });

    await expect(authorizeUserAccess("user-1")).resolves.toBeUndefined();
  });

  it("throws 403 for another user's data", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-2" } }, error: null });

    const error = await rejection("user-1");
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({ statusCode: 403, code: "FORBIDDEN_USER_ACCESS" });
  });

  it("throws 401 when there is no user", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    expectUnauthorized(await rejection());
  });

  it("throws 401 without reporting when logged out", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { status: 401, message: "bad jwt" } });

    expectUnauthorized(await rejection());
    expect(mockCaptureException).not.toHaveBeenCalled();
  });

  it("reports an Auth outage and throws 503 AUTH_UNAVAILABLE", async () => {
    const authError = { status: 502, message: "bad gateway" };
    mockGetUser.mockResolvedValue({ data: { user: null }, error: authError });

    expectAuthUnavailable(await rejection());
    expect(mockCaptureException).toHaveBeenCalledWith(authError, {
      tags: { source: "authorizeUserAccess" },
    });
  });

  it("reports a thrown error and throws 503 AUTH_UNAVAILABLE", async () => {
    const networkError = new Error("network");
    mockGetUser.mockRejectedValue(networkError);

    expectAuthUnavailable(await rejection());
    expect(mockCaptureException).toHaveBeenCalledWith(networkError, {
      tags: { source: "authorizeUserAccess" },
    });
  });
});
