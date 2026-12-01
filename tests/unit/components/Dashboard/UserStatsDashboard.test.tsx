import "@testing-library/jest-dom";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { UserStatsDashboard } from "@/src/components/Dashboard/UserStatsDashboard";
import { useUserBracketsByYearId, useUserStatisticsByYearId } from "@/src/hooks";

vi.mock("@/src/hooks", () => ({
  useConference: () => ({ data: undefined, isLoading: false }),
  useTeam: () => ({ data: undefined, isLoading: false }),
  useTopPickedTeamsByUser: () => ({ data: [], isLoading: false }),
  useUserBracketsByYearId: vi.fn(),
  useUserStatisticsByYearId: vi.fn(),
}));

vi.mock("@/src/components", () => ({
  LoadingBasketball: () => <div>loading</div>,
  StatBubble: ({ statLabel }: { statLabel: string }) => <div>{statLabel}</div>,
  StatList: ({ title }: { title: string }) => <div>{title}</div>,
  UserBracketChart: () => <div>chart</div>,
  statTrend: () => undefined,
}));

type UserStatistics = ReturnType<typeof useUserStatisticsByYearId>;

function mockUserStatistics(overrides: Partial<UserStatistics>) {
  // cast: the dashboard reads only the fields each test sets; the rest stay undefined
  vi.mocked(useUserStatisticsByYearId).mockReturnValue({
    isLoadingUserStatisticsByYearId: false,
    noStatsForYear: false,
    ...overrides,
  } as UserStatistics);
}

function mockUserBrackets(brackets: { score: number; created_at: string }[]) {
  // cast: the dashboard reads only data and isLoading from this query
  vi.mocked(useUserBracketsByYearId).mockReturnValue({
    data: brackets,
    isLoading: false,
  } as unknown as ReturnType<typeof useUserBracketsByYearId>);
}

describe("UserStatsDashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUserBrackets([]);
  });

  it("shows an empty state instead of stats when the player has no stats for the year", () => {
    mockUserStatistics({ noStatsForYear: true });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText("No brackets for this year yet")).toBeInTheDocument();
    expect(screen.queryByText("High Score")).not.toBeInTheDocument();
    expect(screen.queryByText("Top Picked Champion")).not.toBeInTheDocument();
  });

  it("says stats are on the way when the player has brackets but no stats yet (stats refresh every 30 minutes)", () => {
    mockUserBrackets([{ score: 80, created_at: "2026-12-01T12:00:00Z" }]);
    mockUserStatistics({ noStatsForYear: true });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(
      screen.getByText("Your stats for this year will show up within 30 minutes")
    ).toBeInTheDocument();
    expect(screen.queryByText("No brackets for this year yet")).not.toBeInTheDocument();
  });

  it("shows the stats when the player has stats for the year", () => {
    mockUserStatistics({ noStatsForYear: false, highScore: 120 });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText("High Score")).toBeInTheDocument();
    expect(screen.getByText("Top Picked Champion")).toBeInTheDocument();
    expect(screen.queryByText("No brackets for this year yet")).not.toBeInTheDocument();
  });
});
