import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// Pins which year the dashboard shows: the latest until the player picks one, then the pick.

vi.mock("@/src/hooks", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  useProfile: () => ({ data: { username: "p" }, isLoading: false }),
  useYears: () => ({
    data: [
      { id: "y1", year: 2024 },
      { id: "y2", year: 2025 },
    ],
    isLoading: false,
  }),
}));

vi.mock("@/src/components", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    LineSpacer: () => null,
    LoadingBasketball: () => null,
    Tabs: Pass,
    TabsContent: Pass,
    TabsList: Pass,
    TabsTrigger: Pass,
    SelectField: ({ value, onValueChange }: { value: string; onValueChange: (v: string) => void }) => (
      <select aria-label="year" value={value} onChange={(e) => onValueChange(e.target.value)}>
        <option value="" />
        <option value="y1">2024</option>
        <option value="y2">2025</option>
      </select>
    ),
    UserStatsDashboard: ({ yearId }: { yearId: string }) => <div data-testid="user-stats">{yearId}</div>,
    MadnessPrepDashboard: ({ yearId }: { yearId: string }) => <div data-testid="prep">{yearId}</div>,
  };
});

import { Dashboard } from "@/src/components/Dashboard/Dashboard";

afterEach(cleanup);

function shownYears() {
  return [
    (screen.getByLabelText("year") as HTMLSelectElement).value,
    screen.getByTestId("user-stats").textContent,
    screen.getByTestId("prep").textContent,
  ];
}

describe("Dashboard year", () => {
  it("shows the latest year when none is picked", () => {
    render(<Dashboard />);
    expect(shownYears()).toEqual(["y2", "y2", "y2"]);
  });

  it("keeps the year the player picks", () => {
    const { rerender } = render(<Dashboard />);
    fireEvent.change(screen.getByLabelText("year"), { target: { value: "y1" } });
    expect(shownYears()).toEqual(["y1", "y1", "y1"]);
    rerender(<Dashboard />);
    expect(shownYears()).toEqual(["y1", "y1", "y1"]);
  });
});
