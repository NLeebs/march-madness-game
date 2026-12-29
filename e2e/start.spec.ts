import type { Page } from "@playwright/test";
import { isSeasonPhase } from "@/store/gamePhase";
import { test, expect } from "./support/test";
import { assertNoHorizontalScroll } from "./support/layout";
import { readState } from "./support/state";
import { PHASE_TIMEOUTS } from "./support/timeouts";

const startButton = (page: Page) =>
  page.getByRole("button", { name: "Start the game" });

test("starts the latest complete year and reaches the regular season", async ({ page, backend }) => {
  await page.goto("/");
  await startButton(page).click();
  await expect(page.getByTestId("regular-season")).toBeVisible({ timeout: PHASE_TIMEOUTS.toSeason });
  expect(backend.requestedPaths).toContain("/api/team-statistics/e2e00000-0000-4000-8000-000000002025");
  expect(isSeasonPhase((await readState(page)).appState.phase)).toBe(true);
});

test.describe("slow team stats", () => {
  test.use({ backendOptions: { teamStatsDelayMs: 2000 } });

  test("start waits for slow team stats", async ({ page }) => {
    await page.goto("/");
    await expect(startButton(page)).toBeDisabled();
    await expect(page.getByTestId("regular-season")).toHaveCount(0);
    await expect(startButton(page)).toBeEnabled({ timeout: PHASE_TIMEOUTS.toSeason });
    await startButton(page).click();
    await expect(page.getByTestId("regular-season")).toBeVisible({ timeout: PHASE_TIMEOUTS.toSeason });
  });
});

test("choosing the older year plays that year's league", async ({ page, backend }) => {
  await page.goto("/");
  await expect(startButton(page)).toBeEnabled({ timeout: PHASE_TIMEOUTS.toSeason });
  const olderStats = page.waitForResponse("**/api/team-statistics/e2e00000-0000-4000-8000-000000002024");
  await page
    .getByText("Select the tournament year")
    .locator("..")
    .getByRole("combobox")
    .click();
  await page.getByRole("option", { name: "2024" }).click();
  await olderStats;
  await expect(startButton(page)).toBeEnabled({ timeout: PHASE_TIMEOUTS.toSeason });
  await startButton(page).click();
  await expect(page.getByTestId("regular-season")).toBeVisible({ timeout: PHASE_TIMEOUTS.toSeason });
  expect(backend.requestedPaths).toContain("/api/team-statistics/e2e00000-0000-4000-8000-000000002024");
  // conf01 is dropped from the older year; team001 belongs to it.
  await expect(page.getByText("team001", { exact: true })).toHaveCount(0);
  await expect(page.getByText("team360", { exact: true })).not.toHaveCount(0);
});

test("an unfinished season is not the default, and says whole how current it is @mobile-too", async ({ page }) => {
  await page.goto("/");
  const yearSelect = page.getByText("Select the tournament year").locator("..").getByRole("combobox");
  await expect(yearSelect).toHaveText("2025");
  await expect(startButton(page)).toBeEnabled({ timeout: PHASE_TIMEOUTS.toSeason });

  await yearSelect.click();
  await page.getByRole("option", { name: "2026 (stats as of Mar 14)" }).click();

  await expect(yearSelect).toHaveText("2026 (stats as of Mar 14)");
  const value = await yearSelect.locator("span").first().evaluate((span) => ({
    needs: span.scrollWidth,
    has: span.clientWidth,
  }));
  expect(value.has).toBeGreaterThan(0);
  expect(value.needs, "the label is cut off").toBeLessThanOrEqual(value.has);
  await assertNoHorizontalScroll(page);
  await expect(startButton(page)).toBeEnabled({ timeout: PHASE_TIMEOUTS.toSeason });
});

test("the proxy does not hang on the fake Supabase URL", async ({ page }) => {
  const started = Date.now();
  await page.goto("/", { waitUntil: "commit" });
  // A real hang on the fake URL lasts far longer than 5 s, so the bound is loose on purpose.
  expect(Date.now() - started).toBeLessThan(5_000);
});
