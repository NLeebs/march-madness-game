import type { Page } from "@playwright/test";
import { test, expect } from "./support/test";
import { readState } from "./support/state";
import { GAME_BUDGET_MS, PHASE_TIMEOUTS } from "./support/timeouts";
import { checkGameCounts, checkConferenceChampions } from "./checks/season";
import { checkCascadeClears } from "./checks/picks";
import { checkHighlights, checkScore, checkRecap, checkPersistPayload } from "./checks/results";
import type { GamePage, RecordedPick } from "./support/game";
import { assertDialogCoversBadges, assertRoundUnclipped } from "./support/layout";

// Random games may have no overtime or buzzer beater; the badge check needs badges every time.
test.use({ backendOptions: { flagEveryGame: true } });

/** Every matchup of the round on show is on screen and not cut off. */
async function checkShownRoundUnclipped(page: Page): Promise<void> {
  await assertRoundUnclipped(page, (await readState(page)).uiState.selectedRound);
}

/** Collects every `team` string in the (nested) picks tree. */
function pickedTeams(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((child) => pickedTeams(child, found));
  } else if (node && typeof node === "object") {
    Object.entries(node).forEach(([key, value]) => {
      if (key === "team" && typeof value === "string" && value !== "") found.push(value);
      else pickedTeams(value, found);
    });
  }
  return found;
}

/** Plays through to the recap and logs how long each phase took. */
async function playToRecap(game: GamePage, page: Page, label: string): Promise<RecordedPick[]> {
  const times: string[] = [];
  const timed = async (phase: string, fn: () => Promise<unknown>) => {
    const started = Date.now();
    await fn();
    times.push(`${phase}=${Date.now() - started}ms`);
  };
  await timed("toSeason", () => game.start());
  await timed("season", () => game.finishSeason());
  // "Go to Tournament" only appears once Selection Sunday starts, so after finishSeason the
  // screen is already in its Selection Sunday view: records and trophy icons both show.
  await checkGameCounts(page);
  await checkConferenceChampions(page);
  await timed("toSelection", () => game.goToTournament());
  await game.checkNoOverlap("bracket picks");
  await checkShownRoundUnclipped(page);
  // Changing an earlier pick must clear that team from later rounds; checked before the final picks.
  let picks: RecordedPick[] = [];
  await timed("picks", async () => {
    picks = await game.makePicks(1, {
      beforeRound: async (round) => {
        if (round === "finals") await checkCascadeClears(page);
      },
    });
  });
  await timed("tournament", () => game.playTournament());
  await game.checkNoOverlap("tournament finished");
  await checkShownRoundUnclipped(page);
  console.log(`[phase timings] ${label}: ${times.join(" ")}`);
  return picks;
}

test("plays a full game and restarts into a clean second game @every-size", async ({
  page,
  game,
  backend,
}) => {
  test.setTimeout(2 * GAME_BUDGET_MS + 60_000);

  await game.open();
  const picks = await playToRecap(game, page, "game 1");
  await checkScore(page, await checkHighlights(page));
  const recap = await game.openRecap();
  await expect(recap).toBeVisible();
  await checkRecap(recap, page);
  await assertDialogCoversBadges(recap);
  await checkPersistPayload(backend, picks, false, page);
  const started = Date.now();
  await game.restart();
  console.log(`[phase timings] restart: toStart=${Date.now() - started}ms`);

  const state = await readState(page);
  expect(pickedTeams(state.tournamentPlayersPicks.picks), "picks after restart").toEqual([]);
  expect(state.tournament.playerScore).toBe(0);
  for (const [region, seeds] of Object.entries(state.tournament.tournamentSeeds)) {
    expect(seeds, `seeds for ${region} after restart`).toEqual([]);
  }
  // The start screen re-registers every team with a blank record once the stats reload, so
  // "clean" means every record is 0-0 with no selection score (not that the map is empty).
  const records = Object.values(state.regularSeasonRecords.records);
  expect(records.filter((r) => r.wins !== 0 || r.losses !== 0 || r.tournamentSelectionScore !== 0)).toEqual([]);
  expect(state.regularSeasonRecords.weeksPlayed).toBe(0);

  await playToRecap(game, page, "game 2");
  await game.openRecap();
});

test("reload mid-tournament returns to a clean start", async ({ page, game }) => {
  // The auto `errors` fixture fails this test on any console or page error, including after the reload.
  test.setTimeout(GAME_BUDGET_MS + 60_000);

  // The server plays the whole tournament in one request, so the only "mid" state is the
  // bracket submitted with that request still pending: hold it open, reload while it is in
  // flight, and assert that is where we reloaded.
  let requestStarted = false;
  await page.route("**/api/bracket/simulation", () => {
    requestStarted = true; // never fulfilled: the request stays in flight
  });

  await game.open();
  await game.start();
  await game.finishSeason();
  await game.goToTournament();
  await game.makePicks(1);
  await game.submitPicks();
  await expect.poll(() => requestStarted, { message: "tournament request in flight" }).toBe(true);
  const before = (await readState(page)).appState;
  expect(before.phase, "reloading on the bracket with the tournament request pending").toBe("picks");

  await page.reload();

  const startButton = page.getByRole("button", { name: "Start the game" });
  await expect(startButton, "phase: start screen after reload").toBeVisible({
    timeout: PHASE_TIMEOUTS.toStart,
  });
  const after = (await readState(page)).appState;
  expect(after.phase).toBe("start");
  await expect(page.getByTestId("regular-season")).toHaveCount(0);
  await page.unroute("**/api/bracket/simulation");
  await game.start();
});

test("double-clicking Start plays the season once", async ({ page, game }) => {
  test.setTimeout(PHASE_TIMEOUTS.toSeason + PHASE_TIMEOUTS.season + 60_000);
  await game.open();
  await page.getByRole("button", { name: "Start the game" }).dblclick();
  await game.finishSeason();
  await checkGameCounts(page);
});
