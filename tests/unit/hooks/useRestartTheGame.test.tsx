import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRestartTheGame } from "@/src/hooks/useRestartTheGame";
import { tournamentActions } from "@/store";

const dispatch = vi.fn();

vi.mock("react-redux", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-redux")>()),
  useDispatch: () => dispatch,
}));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  dispatch.mockClear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useRestartTheGame", () => {
  it("clears the game without fetching the years or setting a year", async () => {
    // The start screen falls back to the latest year and Start sets the year, so the restart
    // leaves it clear: a late years fetch would undo a year the player picked meanwhile.
    const { result } = renderHook(() => useRestartTheGame());

    await result.current.restartTheGame();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(dispatch.mock.calls.map(([action]) => action.type)).toEqual([
      "appState/restartGame",
      "uiState/restartGame",
      "teamSchedule/restartGame",
      "regularSeasonRecords/restartGame",
      "tournamentPlayersPicks/restartGame",
      "tournament/restartGame",
      "teamStats/restartGame",
    ]);
    expect(dispatch).not.toHaveBeenCalledWith(tournamentActions.setYearId(expect.anything()));
  });
});
