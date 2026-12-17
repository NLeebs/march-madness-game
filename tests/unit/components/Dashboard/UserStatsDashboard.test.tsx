import "@testing-library/jest-dom/vitest";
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

const BRACKETS_ERROR = "Couldn't load your brackets. Please try again later.";
const STATS_ERROR = "Couldn't load your stats. Please try again later.";

type UserStatistics = ReturnType<typeof useUserStatisticsByYearId>;

function mockUserStatistics(overrides: Partial<UserStatistics>) {
  // cast: the dashboard reads only the fields each test sets; the rest stay undefined
  vi.mocked(useUserStatisticsByYearId).mockReturnValue({
    isLoadingUserStatisticsByYearId: false,
    noStatsForYear: false,
    isUserStatisticsError: false,
    ...overrides,
  } as UserStatistics);
}

function mockUserBrackets(brackets: { score: number; created_at: string }[]) {
  // cast: the dashboard reads only data, isLoading and isError from this query
  vi.mocked(useUserBracketsByYearId).mockReturnValue({
    data: brackets,
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useUserBracketsByYearId>);
}

function mockUserBracketsFailed() {
  // cast: a failed query has no data
  vi.mocked(useUserBracketsByYearId).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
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

  it("does not say 'no brackets' when the brackets query failed (the player may have some)", () => {
    mockUserBracketsFailed();
    mockUserStatistics({ noStatsForYear: true });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText("No stats for this year yet")).toBeInTheDocument();
    expect(screen.queryByText("No brackets for this year yet")).not.toBeInTheDocument();
  });

  it("says the brackets could not load instead of 'Play some games!' when the brackets query failed", () => {
    mockUserBracketsFailed();
    mockUserStatistics({ noStatsForYear: false, highScore: 120 });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText(BRACKETS_ERROR)).toBeInTheDocument();
    expect(screen.queryByText("Play some games!")).not.toBeInTheDocument();
  });

  it("says the stats could not load instead of showing zeroed stats when the stats query failed", () => {
    mockUserStatistics({ isUserStatisticsError: true });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText(STATS_ERROR)).toBeInTheDocument();
    expect(screen.queryByText("High Score")).not.toBeInTheDocument();
    expect(screen.queryByText("Top Picked Champion")).not.toBeInTheDocument();
  });
});
