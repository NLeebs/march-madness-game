import "@testing-library/jest-dom";
import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatBubble } from "@/src/components/Dashboard/StatBubble";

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

  it("renders the value of a present stat", () => {
    render(<StatBubble statLabel="Correct" stat={42} percentage />);
    expect(screen.getByText("42%")).toBeInTheDocument();
  });
});
