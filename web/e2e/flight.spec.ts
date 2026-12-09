import { expect, starPosition, test, waitForSky } from "./fixtures";

type Pose = { position: [number, number, number]; forward: [number, number, number] };

const pose = (page: import("@playwright/test").Page): Promise<Pose> => page.evaluate(() => window.__xgalaxy!.pose());
const dist = (a: Pose, b: Pose) =>
  Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1], a.position[2] - b.position[2]);
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);

test.describe("first-person flight", () => {
  test("W flies forward, and the ship glides on after the key is released", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const start = await pose(page);
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(600);
    await page.keyboard.up("KeyW");
    const released = await pose(page);
    const moved = [0, 1, 2].map((k) => released.position[k]! - start.position[k]!);
    expect(dist(released, start)).toBeGreaterThan(5);
    // Along the view direction, not sideways.
    expect(dot(moved, start.forward) / dist(released, start)).toBeGreaterThan(0.95);
    // Inertia: the camera keeps drifting after release (software WebGL may render slowly, so poll).
    await expect.poll(async () => dist(await pose(page), released), { timeout: 3000 }).toBeGreaterThan(1);
    await expect(page.getByTestId("flight-speed")).toContainText("×");
  });

  test("Shift boosts and the wheel changes cruise speed", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const speed = page.getByTestId("flight-speed");
    await expect(speed).toContainText("cruise 1.0×");
    const box = (await page.getByTestId("galaxy").boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height - 60);
    await page.mouse.wheel(0, -100);
    await expect(speed).toContainText("cruise 1.2×");

    // The readout's first number is the current speed in units of the default cruise speed.
    const current = async () => Number((await speed.innerText()).split("×")[0]);
    await page.keyboard.down("KeyW");
    await expect.poll(current, { timeout: 5000 }).toBeGreaterThan(0.8);
    expect(await current()).toBeLessThanOrEqual(1.25);
    await page.keyboard.down("Shift");
    await expect(speed).toContainText("boost");
    await expect.poll(current, { timeout: 8000 }).toBeGreaterThan(3);
    await page.keyboard.up("Shift");
    await page.keyboard.up("KeyW");
    await expect(speed).not.toContainText("boost", { timeout: 8000 });
  });

  test("dragging turns the view, and a drag does not select a star", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const before = await pose(page);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 200, p.y + 40, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const after = await pose(page);
    expect(dot(before.forward, after.forward)).toBeLessThan(0.97);
    // Same seat, new heading.
    expect(dist(before, after)).toBeLessThan(1);
    await expect(page.getByTestId("side-panel")).toBeHidden();
  });

  test("typing in the search box does not fly the camera", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const before = await pose(page);
    await page.getByTestId("search-input").fill("");
    await page.getByTestId("search-input").pressSequentially("wasd", { delay: 40 });
    await page.waitForTimeout(300);
    expect(dist(await pose(page), before)).toBeLessThan(0.01);
  });

  test("H flies back home after moving away", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const home = await pose(page);
    await page.keyboard.down("KeyD");
    await page.waitForTimeout(500);
    await page.keyboard.up("KeyD");
    await page.waitForTimeout(300);
    expect(dist(await pose(page), home)).toBeGreaterThan(5);
    await page.keyboard.press("KeyH");
    await expect.poll(async () => dist(await pose(page), home), { timeout: 6000 }).toBeLessThan(0.5);
  });

  test("selecting a goal flies the camera to it", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId("side-panel")).toBeVisible();
    // After the fly-to, the selected star sits in the middle of the view.
    await expect
      .poll(
        async () => {
          const s = await starPosition(page, 0);
          return Math.hypot(s.x - 640, s.y - 400);
        },
        { timeout: 6000 },
      )
      .toBeLessThan(4);
  });
});

test.describe("controls overlay", () => {
  test.use({ firstVisit: true });

  test("opens on the first visit, closes for good, and comes back with ?", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const help = page.getByTestId("flight-help");
    await expect(help).toBeVisible();
    await expect(help).toContainText("boost");
    await page.getByTestId("help-close").click();
    await expect(help).toBeHidden();
    await page.reload();
    await waitForSky(page);
    await expect(help).toBeHidden();
    await page.keyboard.press("?");
    await expect(help).toBeVisible();
    await page.getByTestId("help-toggle").click();
    await expect(help).toBeHidden();
  });
});
