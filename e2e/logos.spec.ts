import { test, expect } from "./support/test";
import { e2eMissingLogoStats } from "./fixtures/league";

// The logo files and the rewrite in next.config.js, asked from the real server.
const optimized = (path: string) => `/_next/image?url=${encodeURIComponent(path)}&w=64&q=75`;

test("a school without a logo file gets the basketball, also through next/image", async ({ request }) => {
  const placeholder = await request.get("/placeholder-team-logo.png");
  expect(placeholder.status()).toBe(200);
  const ball = await placeholder.body();
  const missing = await request.get("/team-logos/no-such-school.png");
  expect(missing.status()).toBe(200);
  expect((await missing.body()).equals(ball)).toBe(true);

  const small = await request.get(optimized("/team-logos/no-such-school.png"));
  expect(small.status()).toBe(200);
  expect(small.headers()["content-type"]).toMatch(/^image\//);
  const smallBall = await request.get(optimized("/placeholder-team-logo.png"));
  expect((await small.body()).equals(await smallBall.body())).toBe(true);
});

test("a school with a logo file gets its own", async ({ request }) => {
  const ball = await (await request.get("/placeholder-team-logo.png")).body();
  const duke = await request.get("/team-logos/duke.png");
  expect(duke.status()).toBe(200);
  expect((await duke.body()).equals(ball)).toBe(false);
  expect((await request.get("/team-logos/acc/DukeLogo.png")).status()).toBe(200);
});

test.describe("in the game", () => {
  test.use({ backendOptions: { teamStats: e2eMissingLogoStats } });

  test("a team without a logo file shows the basketball", async ({ page, game }) => {
    await game.open();
    await game.start();

    // Loaded, not only addressed: a broken image has no natural width.
    const logo = page.locator('img[alt="Team Logo"]').first();
    await expect(logo).toHaveAttribute("src", /no-such-school/);
    await expect
      .poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
  });
});
