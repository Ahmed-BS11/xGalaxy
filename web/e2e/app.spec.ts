import type { Locator } from "@playwright/test";
import { expect, FIXTURE, starPosition, test, waitForSky } from "./fixtures";

/** The player box `over` covers the clip box `box` (it is positioned over it every frame). */
async function expectOver(over: Locator, box: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const [a, b] = [await over.boundingBox(), await box.boundingBox()];
      if (!a || !b) return Number.POSITIVE_INFINITY;
      return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
    })
    .toBeLessThan(1.5);
}

test.describe("star map on the fixture bundle", () => {
  test("hovering a star shows the card with a replay", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x - 30, p.y - 30);
    await page.mouse.move(p.x, p.y, { steps: 4 });
    const card = page.getByTestId("hover-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText(FIXTURE.row0Player);
    await expect(card).toContainText("Czech Republic");
    await expect(card.getByTestId("replay-mini").locator("svg .step").first()).toBeVisible();
    // The mini replay plays once and stops at the end of its timeline.
    await expect(card.getByTestId("replay-mini")).toHaveAttribute("data-t", "1.000", { timeout: 10_000 });
    await page.mouse.move(5, 790);
    await expect(card).toBeHidden();
  });

  test("clicking a star opens the side panel with the large replay", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await page.mouse.click(p.x, p.y);
    const panel = page.getByTestId("side-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText(FIXTURE.row0Player);
    const replay = panel.getByTestId("replay-large");
    await expect(replay.locator("svg")).toBeVisible();
    await expect(panel).toContainText("fixture description");
    // Pause, then scrub to the end: the freeze frame is fully shown.
    await panel.getByTestId("replay-toggle").click();
    await expect(panel.getByTestId("replay-toggle")).toHaveAttribute("aria-label", "Play replay");
    await panel.getByTestId("replay-scrub").fill("1000");
    await expect(replay).toHaveAttribute("data-t", "1.000");
    await expect(replay.locator(".replay-freeze")).toHaveCSS("opacity", "1");
    expect(new URL(page.url()).searchParams.get("goal")).toBe(FIXTURE.goalIds[0]);
    await panel.getByTestId("close-panel").click();
    await expect(panel).toBeHidden();
  });

  test("Find similar draws lines to the neighbours and lists them", async ({ app: page }) => {
    await page.goto(`./?goal=${FIXTURE.goalIds[2]}`);
    await waitForSky(page);
    const panel = page.getByTestId("side-panel");
    await expect(panel).toBeVisible();
    expect(await page.evaluate(() => window.__xgalaxy!.neighborSegments())).toBe(0);
    await panel.getByTestId("find-similar").click();
    const list = panel.getByTestId("neighbor-list");
    await expect(list.locator("li")).toHaveCount(6);
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.neighborSegments())).toBe(6);
    // Row 2's fused and semantic lists share their head but differ further down.
    const fused = await list.innerText();
    await panel.getByTestId("view-semantic").click();
    await expect.poll(() => list.innerText()).not.toBe(fused);
    expect(new URL(page.url()).searchParams.get("view")).toBe("semantic");
    // A neighbour is clickable and becomes the selection (row 3, the nearest semantic neighbour).
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Ismaïla Sarr");
    await list.locator("li button").first().click();
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Moisés Isaac Caicedo Corozo");
    expect(new URL(page.url()).searchParams.get("goal")).toBe(FIXTURE.goalIds[3]);
  });

  test("the finish view lists neighbours by how the goal was struck", async ({ app: page }) => {
    await page.goto(`./?goal=${FIXTURE.goalIds[2]}`);
    await waitForSky(page);
    const panel = page.getByTestId("side-panel");
    const finish = panel.getByTestId("view-finish");
    await expect(finish).toHaveAttribute("title", /technique, body part, delivery/);
    await finish.click();
    await expect(finish).toHaveAttribute("aria-checked", "true");
    await expect(panel.getByTestId("neighbor-list").locator("li")).toHaveCount(6);
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.neighborSegments())).toBe(6);
    expect(new URL(page.url()).searchParams.get("view")).toBe("finish");
  });

  test("deep link restores the selection and the neighbour view", async ({ app: page }) => {
    await page.goto(`./?goal=${FIXTURE.goalIds[0]}&view=geometry`);
    await waitForSky(page);
    const panel = page.getByTestId("side-panel");
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText(FIXTURE.row0Player);
    await expect(panel.getByTestId("view-geometry")).toHaveAttribute("aria-checked", "true");
    await expect(panel.getByTestId("neighbor-list").locator("li")).toHaveCount(6);
  });

  test("a curated goal opens on its clip, with the replay one tap away", async ({ app: page }) => {
    await page.goto(`./?goal=${FIXTURE.goalIds[0]}`);
    await waitForSky(page);
    await expect(page.getByTestId("side-panel")).toBeVisible();
    await expect(page.getByTestId("watch")).toHaveCount(0);
    await expect(page.getByTestId("media-video")).toHaveCount(0);
    await expect(page.locator("iframe")).toHaveCount(0);
    // The poster is requested at once (and aborted here, like every external request).
    const poster = page.waitForRequest("https://i.ytimg.com/vi/fixture-video-id/hqdefault.jpg");
    await page.goto(`./?goal=${FIXTURE.highlightGoalId}`);
    await waitForSky(page);
    await poster;
    const panel = page.getByTestId("side-panel");
    // The player is laid over the panel's video box from outside the panel (moving an iframe reloads it).
    const player = page.getByTestId("clip-player");
    await expect(player).toHaveAttribute("src", /\/embed\/fixture-video-id\?start=30&end=42&.*controls=1/);
    await expect(page.locator("iframe")).toHaveCount(1);
    await expectOver(page.locator("[data-slot=panel]"), panel.getByTestId("clip-frame"));
    // The player never reports playing here, so it stays hidden behind the loading state.
    await expect(panel.getByTestId("clip-frame")).toHaveAttribute("data-live", "false");
    await expect(panel.getByRole("status", { name: "Loading clip" })).toBeVisible();
    await expect(page.locator("[data-slot=panel]")).toHaveCSS("opacity", "0");
    await expect(panel.getByTestId("watch-on-youtube")).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=fixture-video-id&t=30s",
    );
    await panel.getByTestId("media-replay").click();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(panel.locator(".replay-large")).toBeVisible();
    await panel.getByTestId("media-video").click();
    await expect(player).toHaveCount(1);
  });

  test("stars with a curated clip are marked once highlights load", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.clipStars())).toBe(1);
  });

  test("resting on a clip star embeds one muted trimmed loop after the delay", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.clipStars())).toBe(1);
    // Record when the iframe is attached, to check it waited for the hover delay.
    await page.evaluate(() => {
      const w = window as unknown as { __clipAt?: number };
      new MutationObserver(() => {
        if (w.__clipAt === undefined && document.querySelector("iframe")) w.__clipAt = performance.now();
      }).observe(document.body, { childList: true, subtree: true });
    });
    const p = await starPosition(page, FIXTURE.highlightRow);
    await page.mouse.move(p.x - 30, p.y - 30);
    const t0 = await page.evaluate(() => performance.now());
    await page.mouse.move(p.x, p.y, { steps: 2 });
    const card = page.getByTestId("hover-card");
    await expect(card).toContainText("Luke Shaw");
    await expect(card).toContainText("clip");
    const frame = page.getByTestId("clip-preview");
    await expect(frame).toHaveCount(1);
    await expectOver(page.locator("[data-slot=hover]"), card.getByTestId("clip-frame"));
    const at = await page.evaluate(() => (window as unknown as { __clipAt?: number }).__clipAt!);
    expect(at - t0).toBeGreaterThanOrEqual(300);
    const src = new URL((await frame.getAttribute("src"))!);
    expect(src.origin + src.pathname).toBe("https://www.youtube-nocookie.com/embed/fixture-video-id");
    expect(Object.fromEntries(src.searchParams)).toMatchObject({
      start: "30",
      end: "42",
      autoplay: "1",
      mute: "1",
      loop: "1",
      playlist: "fixture-video-id",
      // With controls from the start: a click hands this same player to the panel.
      controls: "1",
    });
    await expect(page.locator("iframe")).toHaveCount(1);
    // Leaving the star removes the player.
    await page.mouse.move(5, 790);
    await expect(card).toBeHidden();
    await expect(page.locator("iframe")).toHaveCount(0);
    // Coming back waits the full delay again.
    await page.evaluate(() => delete (window as unknown as { __clipAt?: number }).__clipAt);
    const t1 = await page.evaluate(() => performance.now());
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await expect(page.getByTestId("clip-preview")).toHaveCount(1);
    const again = await page.evaluate(() => (window as unknown as { __clipAt?: number }).__clipAt!);
    expect(again - t1).toBeGreaterThanOrEqual(300);
  });

  test("clicking a star whose preview is playing hands that player to the panel", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.clipStars())).toBe(1);
    const p = await starPosition(page, FIXTURE.highlightRow);
    // Whole pixels: a click event reports integer coordinates, a pointer move fractional ones.
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    await page.mouse.move(x - 30, y - 30);
    await page.mouse.move(x, y, { steps: 2 });
    const preview = page.getByTestId("clip-preview");
    await expect(preview).toHaveCount(1);
    const src = await preview.getAttribute("src");
    // Tag the element: the panel must show this very iframe, not a new one with the same src.
    await preview.evaluate((f) => (f.dataset.mark = "preview"));
    await page.mouse.click(x, y);
    const panel = page.getByTestId("side-panel");
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Luke Shaw");
    const player = page.getByTestId("clip-player");
    await expect(player).toHaveAttribute("data-mark", "preview");
    await expect(player).toHaveAttribute("src", src!);
    await expect(page.locator("iframe")).toHaveCount(1);
    await expectOver(page.locator("[data-slot=panel]"), panel.getByTestId("clip-frame"));
    // The card no longer offers a second player for the goal open in the panel.
    await expect(page.locator("[data-slot=hover]")).toHaveCount(0);
    // Replay and back: the clip is a new player, as before.
    await panel.getByTestId("media-replay").click();
    await expect(page.locator("iframe")).toHaveCount(0);
    await panel.getByTestId("media-video").click();
    await expect(player).toHaveCount(1);
    await expect(player).not.toHaveAttribute("data-mark", "preview");
    await panel.getByTestId("close-panel").click();
    await expect(page.locator("iframe")).toHaveCount(0);
  });

  test("a star without a clip keeps the replay and embeds nothing", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.clipStars())).toBe(1);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x - 30, p.y - 30);
    await page.mouse.move(p.x, p.y, { steps: 4 });
    const card = page.getByTestId("hover-card");
    await expect(card).toContainText(FIXTURE.row0Player);
    await expect(card.getByTestId("replay-mini").locator("svg .step").first()).toBeVisible();
    // Well past the clip delay.
    await page.waitForTimeout(800);
    await expect(card).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(card).not.toContainText("clip");
  });

  test("the clips button flies to a clip goal and plays it in the panel", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const tour = page.getByTestId("clip-tour");
    await expect(tour).toContainText("Watch goal clips (1)");
    // Pointing at the button opens the connection to the player ahead of the click.
    await tour.hover();
    await expect(page.locator('link[rel="preconnect"][href="https://www.youtube-nocookie.com"]')).toHaveCount(1);
    await tour.click();
    await expect(tour).toContainText("Clip 1 / 1");
    await expect(page.getByTestId("side-panel")).toBeVisible();
    await expect(page.getByTestId("watch")).toBeVisible();
    await expect(page.getByTestId("clip-player")).toHaveAttribute("src", /\/embed\/fixture-video-id\?start=30&end=42/);
  });

  test("a search query returns results", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const input = page.getByTestId("search-input");
    await input.focus();
    // Free text: embedded by the stub and ranked over every searchable goal.
    await input.fill("curling shot into the top corner");
    await input.press("Enter");
    const results = page.getByTestId("search-results");
    await expect(results.getByTestId("search-result")).toHaveCount(FIXTURE.nGoals);
    // A team name becomes a chip that restricts the ranking.
    await input.fill("Senegal header");
    await input.press("Enter");
    await expect(results.getByTestId("search-chip")).toHaveText(["team: Senegal"]);
    await expect(results.getByTestId("search-result")).toHaveCount(2);
    // Only names: no text left to embed, so goals sort by xG ascending.
    await input.fill("UEFA Euro");
    await input.press("Enter");
    await expect(results.getByTestId("search-result")).toHaveCount(4);
    await expect(results.getByTestId("search-result").first()).toContainText(FIXTURE.row0Player);
    await expect(results).toContainText("least likely first");
    // Clicking a result opens it.
    await results.getByTestId("search-result").first().click();
    await expect(page.getByTestId("side-panel")).toBeVisible();
  });

  test("filters dim non-matching stars and count matches", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await page.getByTestId("filters-toggle").click();
    await page.getByTestId("filter-competition").selectOption({ label: "FIFA World Cup" });
    await expect(page.getByText("3 of 7 goals")).toBeVisible();
    await expect(page.getByTestId("filters-toggle")).toContainText("3 goals");
  });
});
