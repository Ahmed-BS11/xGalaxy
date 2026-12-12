import type { Locator, Page } from "@playwright/test";
import { expect, FIXTURE, starPosition, test, waitForSky } from "./fixtures";
import { routeStubPlayer, stubCommands, stubState } from "./stubPlayer";

/** Players created for one goal; the two warm players are always there once started. */
function clipFrames(page: Page): Locator {
  return page.locator('iframe:not([data-testid^="clip-warm"])');
}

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
    await expect(replay.locator("svg[role=img]")).toBeVisible();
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
    await expect(clipFrames(page)).toHaveCount(0);
    // The poster is requested at once (and aborted here, like every external request).
    const poster = page.waitForRequest("https://i.ytimg.com/vi/fixture-video-id/hqdefault.jpg");
    await page.goto(`./?goal=${FIXTURE.highlightGoalId}`);
    await waitForSky(page);
    await poster;
    const panel = page.getByTestId("side-panel");
    // The player is laid over the panel's video box from outside the panel (moving an iframe reloads it).
    const player = page.getByTestId("clip-player");
    await expect(player).toHaveAttribute("src", /\/embed\/fixture-video-id\?start=30&end=42&.*controls=1/);
    await expect(clipFrames(page)).toHaveCount(1);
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
    await expect(clipFrames(page)).toHaveCount(0);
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
        if (w.__clipAt === undefined && document.querySelector('iframe:not([data-testid^="clip-warm"])')) w.__clipAt = performance.now();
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
      controls: "0",
    });
    await expect(clipFrames(page)).toHaveCount(1);
    // Leaving the star removes the player.
    await page.mouse.move(5, 790);
    await expect(card).toBeHidden();
    await expect(clipFrames(page)).toHaveCount(0);
    // Coming back waits the full delay again.
    await page.evaluate(() => delete (window as unknown as { __clipAt?: number }).__clipAt);
    const t1 = await page.evaluate(() => performance.now());
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await expect(page.getByTestId("clip-preview")).toHaveCount(1);
    const again = await page.evaluate(() => (window as unknown as { __clipAt?: number }).__clipAt!);
    expect(again - t1).toBeGreaterThanOrEqual(300);
  });

  test.describe("with warm players", () => {
    test.use({ warmPlayers: true });

    test("warm players take a clicked goal and a resting preview by switching videos", async ({ app: page }) => {
      // A stand-in for the embed that speaks the player's postMessage protocol (see e2e/stubPlayer.ts).
      await routeStubPlayer(page);
      await page.goto("./");
      await waitForSky(page);
      await expect(page.locator("[data-warm-ready=true]")).toHaveCount(2, { timeout: 20_000 });
      const panelWarm = page.locator("[data-warm=panel] iframe");
      const hoverWarm = page.locator("[data-warm=hover] iframe");
      await expect(panelWarm).toHaveAttribute("src", /controls=1/);
      await expect(hoverWarm).toHaveAttribute("src", /controls=0/);
      const home = await starPosition(page, FIXTURE.highlightRow);
      // A goal opened with no rest (the clips button): the warm panel player switches
      // to the clip, unmuted; no player is created for it.
      await page.getByTestId("clip-tour").click();
      const panel = page.getByTestId("side-panel");
      await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Luke Shaw");
      await expect(panel.getByTestId("clip-frame")).toHaveAttribute("data-live", "true");
      await expect(page.locator("iframe")).toHaveCount(2);
      await expect(page.getByTestId("clip-player")).toHaveAttribute("src", /controls=1/);
      await expectOver(page.locator("[data-warm=panel]"), panel.getByTestId("clip-frame"));
      const load = { func: "loadVideoById", args: [{ videoId: "fixture-video-id", startSeconds: 30, endSeconds: 42 }] };
      expect(await stubCommands(panelWarm)).toEqual(expect.arrayContaining([expect.objectContaining(load), expect.objectContaining({ func: "unMute" })]));
      // Closed, the panel player pauses and waits, transparent.
      await panel.getByTestId("close-panel").click();
      await expect.poll(async () => (await stubCommands(panelWarm)).at(-2)?.func).toBe("pauseVideo");
      await expect(page.locator("[data-warm=panel]")).toHaveCSS("opacity", "0");
      // Back home, resting on the star: the bare warm preview takes the clip, muted,
      // and the panel player holds it too, hidden and paused.
      await page.keyboard.press("KeyH");
      // Wait for the flight home to end, so the star is back where it started.
      await expect
        .poll(async () => {
          const q = await page.evaluate((r) => window.__xgalaxy!.starScreen(r), FIXTURE.highlightRow);
          return q ? Math.hypot(q.x - home.x, q.y - home.y) : Number.POSITIVE_INFINITY;
        })
        .toBeLessThan(0.5);
      // Whole pixels: a click event reports integer coordinates, a pointer move fractional ones.
      const [x, y] = [Math.round(home.x), Math.round(home.y)];
      await page.mouse.move(x - 30, y - 30);
      await page.mouse.move(x, y, { steps: 2 });
      const card = page.getByTestId("hover-card");
      await expect(card.getByTestId("clip-frame")).toHaveAttribute("data-live", "true");
      await expectOver(page.locator("[data-warm=hover]"), card.getByTestId("clip-frame"));
      expect(await stubCommands(hoverWarm)).toEqual(expect.arrayContaining([expect.objectContaining(load)]));
      await expect.poll(() => stubState(panelWarm)).toBe(2);
      await expect(page.locator("[data-warm=panel]")).toHaveCSS("opacity", "0");
      // The click on the star plays the clip the panel player already holds: no new load.
      const loadsBefore = (await stubCommands(panelWarm)).filter((c) => c.func === "loadVideoById").length;
      await page.mouse.click(x, y);
      await expect(panel.getByTestId("clip-frame")).toHaveAttribute("data-live", "true");
      const after = await stubCommands(panelWarm);
      expect(after.filter((c) => c.func === "loadVideoById")).toHaveLength(loadsBefore);
      expect(after.slice(-3).map((c) => c.func)).toEqual(["seekTo", "playVideo", "unMute"]);
      await expect(page.locator("iframe")).toHaveCount(2);
    });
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
    await expect(clipFrames(page)).toHaveCount(0);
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
    // Clicking a result opens it and folds the results away; focusing the input brings them back.
    await results.getByTestId("search-result").first().click();
    await expect(page.getByTestId("side-panel")).toBeVisible();
    await expect(results).toBeHidden();
    await input.focus();
    await expect(results.getByTestId("search-result")).toHaveCount(4);
    // Escape folds them too, and a click on the focused input reopens them.
    await input.press("Escape");
    await expect(results).toBeHidden();
    await input.click();
    await expect(results).toBeVisible();
  });

  test("football words and constellations give instant results", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    // "/" jumps to the search box; the empty list offers the constellations.
    await page.keyboard.press("Slash");
    const input = page.getByTestId("search-input");
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("option", { name: /Direct Volleys/ }).click();
    const results = page.getByTestId("search-results");
    await expect(results.getByTestId("search-result")).toHaveCount(4);
    await expect(results.getByTestId("search-keyword")).toHaveText(["Direct Volleys"]);
    // A keyword needs no model: volleys and half volleys, least likely first.
    await input.fill("volley");
    await input.press("Enter");
    await expect(results.getByTestId("search-keyword")).toHaveText(["Volley"]);
    await expect(results.getByTestId("search-result")).toHaveCount(4);
    await expect(results).toContainText("least likely first");
    await expect(page.getByTestId("search-refining")).toHaveCount(0);
    // Removing the pill clears the query; the clear button resets everything.
    await results.getByRole("button", { name: "Remove Volley" }).click();
    await expect(input).toHaveValue("");
    await input.fill("Ecua");
    await page.getByRole("option", { name: /Ecuador/ }).click();
    await expect(results.getByTestId("search-chip")).toHaveText(["team: Ecuador"]);
    await page.getByTestId("search-clear").click();
    await expect(results).toBeHidden();
  });

  test("filters dim non-matching stars and count matches", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await page.getByTestId("filters-toggle").click();
    const competition = page.getByTestId("filter-competition");
    await competition.click();
    await competition.fill("world");
    await page.getByRole("option", { name: "FIFA World Cup" }).click();
    await expect(competition).toHaveValue("FIFA World Cup");
    await expect(page.getByText("3 of 7 goals")).toBeVisible();
    await expect(page.getByTestId("filters-toggle")).toContainText("3 goals");
    // The active filter stays visible as a pill once the panel is closed, and removing it lifts the filter.
    await page.getByTestId("filters-toggle").click();
    await expect(page.getByText("3 of 7 goals")).toBeHidden();
    await page.getByRole("button", { name: "Remove the competition filter" }).click();
    await expect(page.getByTestId("filters-toggle")).not.toContainText("goals");
  });

  test("filter fields are keyboard comboboxes", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    await page.getByTestId("filters-toggle").click();
    const team = page.getByTestId("filter-team");
    await team.focus();
    await team.pressSequentially("en");
    // "England" starts with the text, so it comes before "Senegal", which only contains it.
    await expect(page.getByRole("option")).toHaveText(["England", "Senegal"]);
    // Typing makes the first match active; one step down is Senegal.
    await team.press("ArrowDown");
    await team.press("Enter");
    await expect(team).toHaveValue("Senegal");
    await expect(page.getByText("2 of 7 goals")).toBeVisible();
    // The technique strip narrows the same filter set the panel counts.
    await page.getByTestId("technique-dock").getByRole("button", { name: /^Volley,/ }).click();
    await expect(page.getByText("1 of 7 goals")).toBeVisible();
    // Reset clears the panel's fields; the technique stays picked.
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page.getByText("2 of 7 goals")).toBeVisible();
    await expect(team).toHaveValue("");
  });

  test("picking a technique lights its goals and flies to them", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const dock = page.getByTestId("technique-dock");
    // Rarest first, with how many goals each lights.
    await expect(dock.getByRole("button")).toHaveText(["Any7", "Half Volley2", "Volley2", "Normal3"]);
    const start = await page.evaluate(() => window.__xgalaxy!.pose().position);
    const volley = dock.getByRole("button", { name: /^Volley,/ });
    await volley.click();
    await expect(volley).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.litStars())).toEqual([1, 3]);
    // The camera flies to the volleys and ends with both of them on screen.
    await expect
      .poll(async () => {
        const now = await page.evaluate(() => window.__xgalaxy!.pose().position);
        return Math.hypot(now[0] - start[0], now[1] - start[1], now[2] - start[2]);
      })
      .toBeGreaterThan(1);
    await page.waitForTimeout(3500);
    const size = page.viewportSize()!;
    for (const row of [1, 3]) {
      const p = await page.evaluate((r) => window.__xgalaxy!.starScreen(r), row);
      expect(p).not.toBeNull();
      expect(p!.x).toBeGreaterThan(0);
      expect(p!.x).toBeLessThan(size.width);
      expect(p!.y).toBeGreaterThan(0);
      expect(p!.y).toBeLessThan(size.height);
    }
    // Picking it again lifts the filter; arrows move between choices and Enter picks.
    await volley.click();
    await expect(volley).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.litStars().length)).toBe(7);
    await volley.focus();
    await page.keyboard.press("ArrowRight");
    await expect(dock.getByRole("button", { name: /^Normal,/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dock.getByRole("button", { name: /^Normal,/ })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => window.__xgalaxy!.litStars())).toEqual([0, 2, 4]);
  });
});
