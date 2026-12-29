import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

interface FakeSelectProps {
  value: string;
  options: { label: string; value: string }[];
  onValueChange: (value: string) => void;
}

// Pins which year the dashboard shows: the latest until the player picks one, then the pick.

const YEARS = [
  { id: "y1", year: 2024, statsAsOf: "2024-03-17", isComplete: true },
  { id: "y2", year: 2025, statsAsOf: "2025-03-16", isComplete: true },
];
const UNFINISHED = { id: "y3", year: 2026, statsAsOf: "2026-01-04", isComplete: false };
const years = vi.hoisted(() => ({ listed: [] as unknown[] }));

vi.mock("@/src/hooks", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  useProfile: () => ({ data: { username: "p" }, isLoading: false }),
  useYears: () => ({
    data: years.listed,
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
    SelectField: ({ value, options, onValueChange }: FakeSelectProps) => (
      <select aria-label="year" value={value} onChange={(e) => onValueChange(e.target.value)}>
        <option value="" />
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
    UserStatsDashboard: ({ yearId }: { yearId: string }) => <div data-testid="user-stats">{yearId}</div>,
    MadnessPrepDashboard: ({ yearId }: { yearId: string }) => <div data-testid="prep">{yearId}</div>,
  };
});

import { Dashboard } from "@/src/components/Dashboard/Dashboard";

beforeEach(() => {
  years.listed = YEARS;
});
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

  it("opens on the last complete year, and shows an unfinished one when picked", () => {
    years.listed = [...YEARS, UNFINISHED];
    render(<Dashboard />);
    expect(shownYears()).toEqual(["y2", "y2", "y2"]);
    expect(screen.getByRole("option", { name: "2026 (stats as of Jan 4)" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("year"), { target: { value: "y3" } });
    expect(shownYears()).toEqual(["y3", "y3", "y3"]);
  });
});
