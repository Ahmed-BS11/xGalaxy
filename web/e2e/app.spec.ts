import { expect, FIXTURE, starPosition, test, waitForSky } from "./fixtures";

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

  test("Watch loads the embed only when pressed, and only for curated goals", async ({ app: page }) => {
    await page.goto(`./?goal=${FIXTURE.goalIds[0]}`);
    await waitForSky(page);
    await expect(page.getByTestId("side-panel")).toBeVisible();
    await expect(page.getByTestId("watch")).toHaveCount(0);
    await page.goto(`./?goal=${FIXTURE.highlightGoalId}`);
    await waitForSky(page);
    const watch = page.getByTestId("watch");
    await expect(watch).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await watch.getByTestId("watch-button").click();
    await expect(page.locator("iframe")).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/fixture-video-id?start=30",
    );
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
