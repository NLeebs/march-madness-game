import { describe, it, expect, vi, beforeEach } from "vitest";
import { UnauthorizedError } from "@/utils/errorHandling";

const mockGetUser = vi.fn();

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

beforeEach(() => {
  vi.clearAllMocks();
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

  it("throws 401 when Auth returns an error", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: { status: 500, message: "down" },
    });

    expectSignInRequired(await rejection());
  });

  it("throws 401 when getUser throws", async () => {
    mockGetUser.mockRejectedValue(new Error("network"));

    expectSignInRequired(await rejection());
  });
});
