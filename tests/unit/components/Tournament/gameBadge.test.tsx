import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { GameBadge, TournamentMatchup } from "@/src/components";
import { appStateActions } from "@/store";
import type { GameFlags, TournamentMatchup as Matchup } from "@/types";
import { buildLeague } from "@/tests/factories";
import { fieldStore } from "@/tests/game/helpers/fieldStore";
import { renderWithStore } from "@/tests/game/helpers/renderWithStore";

// next/image rejects the test league's relative logo paths.
vi.mock("next/image", () => ({ default: () => null }));

afterEach(cleanup);

describe("GameBadge", () => {
  /** The badge's text as a screen reader gets it: without the aria-hidden emoji. */
  const readText = () => {
    const badge = screen.getByTestId("game-badge").cloneNode(true) as HTMLElement;
    badge.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
    return badge.textContent?.trim();
  };

  it.each<[Partial<GameFlags>, string]>([
    [{ overtimes: 1 }, "OT"],
    [{ overtimes: 2 }, "2OT"],
    [{ buzzerBeater: true }, "Buzzer beater"],
    [{ overtimes: 2, buzzerBeater: true }, "2OT · Buzzer beater"],
  ])("%j reads %s", (flags, text) => {
    render(<GameBadge {...flags} />);
    expect(readText()).toBe(text);
  });

  it("renders nothing without a flag", () => {
    const { container } = render(<GameBadge />);
    expect(container.childElementCount).toBe(0);
  });

  it("hides the siren from screen readers", () => {
    render(<GameBadge buzzerBeater />);
    expect(screen.getByText("🚨").getAttribute("aria-hidden")).toBe("true");
  });
});

describe("TournamentMatchup badge", () => {
  const [winner, loser] = Object.values(buildLeague().conferenceArrays)[0];
  const played = (flags: Partial<GameFlags>): Matchup => [
    { team: winner, seed: 8, score: 71, win: true, ...flags },
    { team: loser, seed: 9, score: 70, win: false },
  ];

  const renderGame = (round: 1 | "playin", flags: Partial<GameFlags>) => {
    const { store } = fieldStore(0);
    store.dispatch(appStateActions.activatePicks());
    renderWithStore(
      <QueryClientProvider client={new QueryClient()}>
        <TournamentMatchup
          round={round}
          region={round === "playin" ? "playin" : "west"}
          index={0}
          matchup={played(flags)}
        />
      </QueryClientProvider>,
      store
    );
    return store;
  };
  const badges = () => screen.queryAllByTestId("game-badge");

  it.each([1, "playin"] as const)(
    "shows a flagged winner's badge once the replay starts, and in recap (round %s)",
    (round) => {
      const store = renderGame(round, { overtimes: 1, buzzerBeater: true });
      expect(badges()).toHaveLength(0);

      act(() => void store.dispatch(appStateActions.activateRound(1)));
      expect(badges()).toHaveLength(1);

      act(() => void store.dispatch(appStateActions.activateRecap()));
      expect(badges()).toHaveLength(1);
    }
  );

  it("shows no badge when the winner has no flags", () => {
    const store = renderGame(1, {});
    act(() => void store.dispatch(appStateActions.activateRound(1)));
    expect(badges()).toHaveLength(0);
  });
});
