import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import { BracketPersistenceRepository } from "@/infrastructure/db/BracketPersistenceRepository";
import { ConferenceRepository } from "@/infrastructure/db/ConferenceRepository";
import { PickRepository } from "@/infrastructure/db/PickRepository";
import { SeedRepository } from "@/infrastructure/db/SeedRepository";
import { TeamRepository } from "@/infrastructure/db/TeamRepository";
import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { UserRepository } from "@/infrastructure/db/UserRepository";

vi.mock("@/infrastructure/db/supabaseServer", () => ({
  createSupabaseServerClient: vi.fn(() => ({})),
}));
vi.mock("@/infrastructure/db/supabaseServiceRole", () => ({
  createSupabaseServiceRoleClient: vi.fn(() => ({})),
}));

describe("repository clients (step 13: reads go through RLS)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["ConferenceRepository", () => new ConferenceRepository()],
    ["PickRepository", () => new PickRepository()],
    ["SeedRepository", () => new SeedRepository()],
    ["TeamRepository", () => new TeamRepository()],
    ["TournamentRepository", () => new TournamentRepository()],
    ["UserRepository", () => new UserRepository()],
  ])("%s reads with the session client, not service role", (_name, create) => {
    create();

    expect(createSupabaseServerClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServiceRoleClient).not.toHaveBeenCalled();
  });

  it("BracketPersistenceRepository writes with service role", () => {
    new BracketPersistenceRepository();

    expect(createSupabaseServiceRoleClient).toHaveBeenCalledTimes(1);
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
});
