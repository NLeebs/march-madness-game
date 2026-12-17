import "@testing-library/jest-dom/vitest";
import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatBubble, statTrend } from "@/src/components/Dashboard/StatBubble";

// Pins what a missing stat shows: nullable stats from the DB reach this prop.
describe("StatBubble", () => {
  it("renders -- for the stat when stat is null", () => {
    render(<StatBubble statLabel="Average" stat={null} />);
    expect(screen.getByText("--")).toBeInTheDocument();
  });

  it("renders -- for the stat when stat is undefined", () => {
    render(<StatBubble statLabel="Average" stat={undefined} />);
    expect(screen.getByText("--")).toBeInTheDocument();
  });

  it("renders 0% for a null percentage stat", () => {
    render(<StatBubble statLabel="Correct" stat={null} percentage />);
    expect(screen.getByText("0%")).toBeInTheDocument();
  });

  it("renders 0 for a stat of 0, not --", () => {
    render(<StatBubble statLabel="Correct Upsets" stat={0} />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("renders 0% for a percentage stat of 0", () => {
    render(<StatBubble statLabel="Correct" stat={0} percentage />);
    expect(screen.getByText("0%")).toBeInTheDocument();
  });

  it("renders the value of a present stat", () => {
    render(<StatBubble statLabel="Correct" stat={42} percentage />);
    expect(screen.getByText("42%")).toBeInTheDocument();
  });
});

// The trend colours a recent average against the overall one; a missing value has no trend.
describe("statTrend", () => {
  it("is up when the recent average is at or above the overall average", () => {
    expect(statTrend(50, 40)).toBe("up");
    expect(statTrend(40, 40)).toBe("up");
  });

  it("is down when the recent average is below the overall average", () => {
    expect(statTrend(30, 40)).toBe("down");
  });

  it("is undefined when either average is missing", () => {
    expect(statTrend(null, 40)).toBeUndefined();
    expect(statTrend(undefined, 40)).toBeUndefined();
    expect(statTrend(40, null)).toBeUndefined();
  });
});
