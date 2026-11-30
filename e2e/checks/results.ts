import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import type { TournamentRound } from "@/types";
import { BRACKET_ROUNDS, PLAYIN_PLACEHOLDERS, nextSlot, type Slot } from "../support/bracketMap";
import type { FakeBackend } from "../support/fakeBackend";
import { verifyFieldToken } from "@/utils/api/fieldToken";
import { E2E_SIGNING_SECRET } from "../support/env";
import { ANON_USER_ID_STORAGE_KEY } from "../support/fakeAuth";
import type { RecordedPick } from "../support/game";
import { expectedScore } from "../support/scoring";
import { readState } from "../support/state";

type PlayinGame = { team: string; win?: boolean }[];
type PlayinMatchups = { elevenSeeds?: PlayinGame[]; sixteenSeeds?: PlayinGame[] };

/** Maps each play-in placeholder to the team that won that play-in game. */
function playinWinners(playin: PlayinMatchups): Record<string, string> {
  const winners: Record<string, string> = {};
  const groups: [string, PlayinGame[] | undefined][] = [
    ["11", playin.elevenSeeds],
    ["16", playin.sixteenSeeds],
  ];
  groups.forEach(([seed, games]) => {
    (games ?? []).forEach((game, i) => {
      const winner = game.find((t) => t.win === true);
      if (winner) winners[`playinGameSeed${seed}Game${i + 1}`] = winner.team;
    });
  });
  return winners;
}

const resolve = (winners: Record<string, string>, team: string) => winners[team] ?? team;

const PICKS_KEY: Partial<Record<TournamentRound, string>> = {
  2: "roundTwoPicks",
  "sweet sixteen": "roundSweetSixteenPicks",
  "elite eight": "roundEliteEightPicks",
  "final four": "roundFinalFourPicks",
  finals: "roundFinalsPicks",
  champion: "champion",
};

type BarInfo = { text: string; team: string; round: string; green: boolean; red: boolean; struck: boolean };

/**
 * Every pick bar (rounds 2 to champion) is green when its pick equals the team in its own
 * matchup card, red with a line-through otherwise. A play-in placeholder counts as equal to the
 * team it resolved to. Returns the points the app should show: each green bar in round R scores
 * ROUND_POINTS of the round before it.
 */
export async function checkHighlights(page: Page): Promise<number> {
  const winners = playinWinners((await readState(page)).tournament.roundOneMatchups.playin as PlayinMatchups);
  expect(Object.keys(winners), "all four play-in games have a winner").toHaveLength(PLAYIN_PLACEHOLDERS.length);

  const bars = await page.getByTestId("pick-bar").evaluateAll((els): BarInfo[] =>
    els.map((el) => {
      // The bar sits inside its matchup card, which carries data-team and holds the team button.
      const card = el.closest<HTMLElement>("[data-team]");
      const button = card?.querySelector<HTMLElement>("button[data-round]");
      return {
        text: (el.textContent ?? "").trim(),
        team: card?.dataset.team ?? "",
        round: button?.dataset.round ?? "",
        green: el.classList.contains("bg-green-100"),
        red: el.classList.contains("bg-red-100"),
        struck: el.classList.contains("line-through"),
      };
    }),
  );

  const expectedBars = BRACKET_ROUNDS.reduce((sum, r) => sum + r.games, 0);
  expect(bars, "one pick bar per team slot in rounds 2 to champion").toHaveLength(expectedBars);

  bars.forEach((bar, i) => {
    const label = `bar ${i} (round ${bar.round}, slot team "${bar.team}", pick "${bar.text}")`;
    const previous = BRACKET_ROUNDS.find((r) => String(r.next) === bar.round);
    expect(previous, `${label}: has a round before it`).toBeDefined();
    expect(bar.text, `${label}: has a pick`).not.toBe("");
    const equal = resolve(winners, bar.text) === resolve(winners, bar.team);
    if (equal) {
      expect(bar.green, `${label}: green`).toBe(true);
      expect(bar.red, `${label}: not red`).toBe(false);
      expect(bar.struck, `${label}: not struck through`).toBe(false);
    } else {
      expect(bar.red, `${label}: red`).toBe(true);
      expect(bar.struck, `${label}: struck through`).toBe(true);
      expect(bar.green, `${label}: not green`).toBe(false);
    }
  });
  const greens = bars.filter((b) => b.green).length;
  expect(greens, "at least one green bar").toBeGreaterThan(0);
  expect(greens, "at least one red bar").toBeLessThan(bars.length);
  return expectedScore(
    bars.map((b) => ({
      round: (b.round === "2" ? 2 : b.round) as TournamentRound,
      correct: b.green,
    })),
  );
}

/** The "Score" value on the page itself (not the copy inside the recap dialog). */
const pageScore = (page: Page): Locator =>
  page.locator('[data-testid="player-score-value"]:not([role="dialog"] *)');

export async function checkScore(page: Page, expected: number): Promise<void> {
  await expect(pageScore(page), "on-page score").toHaveText(String(expected));
}

export async function checkRecap(dialog: Locator, page: Page): Promise<void> {
  const state = await readState(page);
  const champions = state.tournament.champion.champion;
  const pickedChampions = state.tournamentPlayersPicks.picks.champion.champion;
  expect(champions, "champion in state").toBeDefined();
  expect(pickedChampions, "picked champion in state").toBeDefined();
  const champion = champions![0][0];
  const picked = pickedChampions![0][0].team;
  const stats = Object.values(state.teamStats.teamStats ?? {}).find((conf) => champion.team in conf);
  expect(stats, `champion ${champion.team} found in team stats`).toBeDefined();
  const logo = (stats as unknown as Record<string, { logo: string }>)[champion.team].logo;

  await expect(dialog.getByText("We Have a New Champ")).toBeVisible();
  await expect(dialog.getByText(`#${champion.seed} Seed`, { exact: true })).toBeVisible();
  // next/image serves the logo through /_next/image?url=<encoded path>.
  const src = (await dialog.getByRole("img", { name: "Champion's Logo" }).getAttribute("src")) ?? "";
  expect(decodeURIComponent(src), "champion logo src").toContain(logo);

  const verdict =
    champion.team === picked ? "And You're a Genius for Picking Them!" : `Not sure why you picked ${picked}`;
  await expect(dialog.getByText(verdict, { exact: true }), "champion verdict line").toBeVisible();

  const onPage = (await pageScore(page).innerText()).trim();
  await expect(dialog.getByTestId("player-score-value"), "dialog score equals on-page score").toHaveText(onPage);
}

/**
 * The one tournament request carries the right owner, a token for the 68-team field and every pick the
 * player made. The server sees who is signed in from the session, so the body has no userId.
 * anonUserId is always the id the app stored in localStorage (`page` is needed to read it),
 * signed in or not: the server ignores it when the session has a user and falls back to it
 * when the session can't be read. Picks go out as made, with play-in placeholders not yet
 * replaced.
 */
export async function checkPersistPayload(
  backend: FakeBackend,
  picks: RecordedPick[],
  signedIn: boolean,
  page: Page,
): Promise<void> {
  await expect
    .poll(() => backend.persistRequests.length, { message: "tournament request sent" })
    .toBeGreaterThanOrEqual(1);
  expect(backend.persistRequests, "exactly one tournament request").toHaveLength(1);
  const body = backend.persistRequests[0];

  expect(Object.keys(body), "no userId key in payload").not.toContain("userId");
  const stored = await page.evaluate((key) => localStorage.getItem(key), ANON_USER_ID_STORAGE_KEY);
  expect(stored, "anonymous id stored in localStorage").toBeTruthy();
  expect(body.anonUserId, `anonUserId in payload (${signedIn ? "signed in" : "anonymous"})`).toBe(stored);

  // The body is exactly { fieldToken, picks, anonUserId }: year and field live in the signed token.
  expect(Object.keys(body).sort(), "body keys").toEqual(["anonUserId", "fieldToken", "picks"]);
  expect(Object.keys(body), "no field key in payload").not.toContain("field");
  expect(Object.keys(body), "no yearId key in payload").not.toContain("yearId");
  const { field } = verifyFieldToken(body.fieldToken, { secret: E2E_SIGNING_SECRET });
  expect(field.tournamentTeams, "60 tournament teams in the field").toHaveLength(60);
  expect(field.playinTeams.elevenSeeds, "4 eleven-seed play-in teams").toHaveLength(4);
  expect(field.playinTeams.sixteenSeeds, "4 sixteen-seed play-in teams").toHaveLength(4);

  const tree = body.picks as unknown as Record<string, Record<string, { team: string }[][]>>;
  picks.forEach((pick) => {
    const slot: Slot = nextSlot(pick.round, pick.region as Slot["region"], pick.slot);
    const key = PICKS_KEY[slot.round];
    const sent = key ? tree[key]?.[slot.region]?.[slot.matchup]?.[slot.side]?.team : undefined;
    expect(sent, `sent pick for ${String(pick.round)} ${pick.region} #${pick.slot} (${pick.team})`).toBe(pick.team);
  });
}
