import "@testing-library/jest-dom";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { UserStatsDashboard } from "@/src/components/Dashboard/UserStatsDashboard";
import { useUserStatisticsByYearId } from "@/src/hooks";

vi.mock("@/src/hooks", () => ({
  useConference: () => ({ data: undefined, isLoading: false }),
  useTeam: () => ({ data: undefined, isLoading: false }),
  useTopPickedTeamsByUser: () => ({ data: [], isLoading: false }),
  useUserBracketsByYearId: () => ({ data: [], isLoading: false }),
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

describe("UserStatsDashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows an empty state instead of stats when the player has no stats for the year", () => {
    mockUserStatistics({ noStatsForYear: true });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText("No brackets for this year yet")).toBeInTheDocument();
    expect(screen.queryByText("High Score")).not.toBeInTheDocument();
    expect(screen.queryByText("Top Picked Champion")).not.toBeInTheDocument();
  });

  it("shows the stats when the player has stats for the year", () => {
    mockUserStatistics({ noStatsForYear: false, highScore: 120 });

    render(<UserStatsDashboard userId="u1" yearId="y1" />);

    expect(screen.getByText("High Score")).toBeInTheDocument();
    expect(screen.getByText("Top Picked Champion")).toBeInTheDocument();
    expect(screen.queryByText("No brackets for this year yet")).not.toBeInTheDocument();
  });
});
