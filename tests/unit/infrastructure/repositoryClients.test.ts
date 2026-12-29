import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import { BracketPersistenceRepository } from "@/infrastructure/db/BracketPersistenceRepository";
import { RateLimitRepository } from "@/infrastructure/db/RateLimitRepository";
import { ConferenceRepository } from "@/infrastructure/db/ConferenceRepository";
import { PickRepository } from "@/infrastructure/db/PickRepository";
import { SeedRepository } from "@/infrastructure/db/SeedRepository";
import { TeamRepository } from "@/infrastructure/db/TeamRepository";
import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { UserRepository } from "@/infrastructure/db/UserRepository";
import { TeamRegistryRepository } from "@/infrastructure/db/TeamRegistryRepository";
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";

/**
 * A stand-in Supabase client: every property and call returns itself, and
 * awaiting it gives an empty result, so any query chain a method builds runs.
 */
function stubClient(): unknown {
  const client: unknown = new Proxy(function () {}, {
    get: (_target, prop) =>
      prop === "then"
        ? (resolve: (value: unknown) => void) =>
            resolve({ data: [], error: null, count: 0 })
        : client,
    apply: () => client,
  });
  return client;
}

vi.mock("@/infrastructure/db/supabaseServer", () => ({
  createSupabaseServerClient: vi.fn(() => stubClient()),
}));
vi.mock("@/infrastructure/db/supabaseAnon", () => ({
  createSupabaseAnonClient: vi.fn(() => stubClient()),
}));
vi.mock("@/infrastructure/db/supabaseServiceRole", () => ({
  createSupabaseServiceRoleClient: vi.fn(() => stubClient()),
}));

const READ_REPOSITORIES: Array<[string, () => object]> = [
  ["ConferenceRepository", () => new ConferenceRepository()],
  ["PickRepository", () => new PickRepository()],
  ["SeedRepository", () => new SeedRepository()],
  ["TeamRepository", () => new TeamRepository()],
  ["TournamentRepository", () => new TournamentRepository()],
  ["UserRepository", () => new UserRepository()],
];

// Reads public published stats, so it defaults to the cookie-less anon client.
const ANON_READ_REPOSITORIES: Array<[string, () => object]> = [
  ["TeamStatsRepository", () => new TeamStatsRepository()],
];

function methodNames(repository: object): string[] {
  return Object.getOwnPropertyNames(Object.getPrototypeOf(repository)).filter(
    (name) =>
      name !== "constructor" &&
      typeof (repository as Record<string, unknown>)[name] === "function",
  );
}

describe("repository clients (step 13: reads go through RLS)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(READ_REPOSITORIES)("%s is built on the session client, not service role", (_name, create) => {
    create();

    expect(createSupabaseServerClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServiceRoleClient).not.toHaveBeenCalled();
  });

  it.each(ANON_READ_REPOSITORIES)("%s is built on the anon client, not service role", (_name, create) => {
    create();

    expect(createSupabaseAnonClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServiceRoleClient).not.toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it.each(ANON_READ_REPOSITORIES)(
    "%s methods read through the anon client, not service role",
    async (name, create) => {
      const repository = create();
      const methods = methodNames(repository);
      expect(methods.length).toBeGreaterThan(0);

      const usedServiceRole: string[] = [];
      for (const method of methods) {
        vi.mocked(createSupabaseServiceRoleClient).mockClear();
        const call = (repository as Record<string, (...args: unknown[]) => unknown>)[method];
        try {
          await call.call(repository, 1, 1, 1, 1);
        } catch {
          // Mapping an empty stub result may throw; only the client choice matters.
        }
        if (vi.mocked(createSupabaseServiceRoleClient).mock.calls.length > 0)
          usedServiceRole.push(`${name}.${method}`);
      }

      expect(usedServiceRole).toEqual([]);
    },
  );

  it("BracketPersistenceRepository writes with service role", () => {
    new BracketPersistenceRepository();

    expect(createSupabaseServiceRoleClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it("RateLimitRepository uses service role", () => {
    new RateLimitRepository();

    expect(createSupabaseServiceRoleClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it("TeamRegistryRepository uses service role", () => {
    new TeamRegistryRepository();

    expect(createSupabaseServiceRoleClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it("TeamStatSnapshotRepository uses service role", () => {
    new TeamStatSnapshotRepository();

    expect(createSupabaseServiceRoleClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it.each(READ_REPOSITORIES)(
    "%s methods read through the session client, not service role",
    async (name, create) => {
      const repository = create();
      const methods = methodNames(repository);
      expect(methods.length).toBeGreaterThan(0);

      const usedServiceRole: string[] = [];
      for (const method of methods) {
        vi.mocked(createSupabaseServiceRoleClient).mockClear();
        const call = (repository as Record<string, (...args: unknown[]) => unknown>)[method];
        try {
          await call.call(repository, 1, 1, 1, 1);
        } catch {
          // Mapping an empty stub result may throw; only the client choice matters.
        }
        if (vi.mocked(createSupabaseServiceRoleClient).mock.calls.length > 0)
          usedServiceRole.push(`${name}.${method}`);
      }

      expect(usedServiceRole).toEqual([]);
    },
  );
});
