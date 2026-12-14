import { FIXTURE, expect, starPosition, test, waitForSky } from "./fixtures";

type Pose = { position: [number, number, number]; forward: [number, number, number] };

const pose = (page: import("@playwright/test").Page): Promise<Pose> => page.evaluate(() => window.__xgalaxy!.pose());
const dist = (a: Pose, b: Pose) =>
  Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1], a.position[2] - b.position[2]);
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
/** The pose once the camera has stopped moving (a fly-to or glide has finished). */
const settled = async (page: import("@playwright/test").Page): Promise<Pose> => {
  let last = await pose(page);
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(200);
        const now = await pose(page);
        const d = dist(now, last);
        last = now;
        return d;
      },
      { timeout: 15_000 },
    )
    .toBeLessThan(0.01);
  return last;
};

test.describe("first-person flight", () => {
  test("W flies forward, and the ship glides on after the key is released", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const start = await pose(page);
    await page.keyboard.down("KeyW");
    // Software WebGL renders few frames a second, so wait for the distance, not a fixed time.
    await expect.poll(async () => dist(await pose(page), start)).toBeGreaterThan(5);
    await page.keyboard.up("KeyW");
    const released = await pose(page);
    const moved = [0, 1, 2].map((k) => released.position[k]! - start.position[k]!);
    expect(dist(released, start)).toBeGreaterThan(5);
    // Along the view direction, not sideways.
    expect(dot(moved, start.forward) / dist(released, start)).toBeGreaterThan(0.95);
    // Inertia: the camera keeps drifting after release (software WebGL may render slowly, so poll).
    await expect.poll(async () => dist(await pose(page), released)).toBeGreaterThan(1);
    await expect(page.getByTestId("flight-speed")).toContainText("×");
  });

  test("Shift boosts and + / - change the cruise speed", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const speed = page.getByTestId("flight-speed");
    await expect(speed).toContainText("cruise 1.0×");
    await page.keyboard.press("Equal");
    await expect(speed).toContainText("cruise 1.3×");
    await page.keyboard.press("Minus");
    await expect(speed).toContainText("cruise 1.0×");

    // The readout's first number is the current speed in units of the default cruise speed.
    const current = async () => Number((await speed.innerText()).split("×")[0]);
    await page.keyboard.down("KeyW");
    await expect.poll(current).toBeGreaterThan(0.8);
    expect(await current()).toBeLessThanOrEqual(1.05);
    await page.keyboard.down("Shift");
    await expect(speed).toContainText("boost");
    await expect.poll(current).toBeGreaterThan(3);
    await page.keyboard.up("Shift");
    await page.keyboard.up("KeyW");
    await expect(speed).not.toContainText("boost");
  });

  test("the wheel glides forward and back along the view", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const start = await pose(page);
    const box = (await page.getByTestId("galaxy").boundingBox())!;
    // Open sky right of centre, clear of the overlays along the edges (the clips button sits bottom-left).
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => dist(await pose(page), start)).toBeGreaterThan(20);
    const ahead = await pose(page);
    const moved = [0, 1, 2].map((k) => ahead.position[k]! - start.position[k]!);
    expect(dot(moved, start.forward) / dist(ahead, start)).toBeGreaterThan(0.95);
  });

  test("holding the left button flies forward, and the release is not a click", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const start = await pose(page);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await expect.poll(async () => dist(await pose(page), start)).toBeGreaterThan(30);
    await page.mouse.up();
    const end = await pose(page);
    const moved = [0, 1, 2].map((k) => end.position[k]! - start.position[k]!);
    expect(dot(moved, start.forward) / dist(end, start)).toBeGreaterThan(0.95);
    await expect(page.getByTestId("side-panel")).toBeHidden();
  });

  test("an unhurried click on a star still selects it", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    // A press of about 200 ms: longer than a quick tap, shorter than the hold that
    // flies (250 ms). The browser measures the press; a test runner starved of CPU
    // can stretch it past the hold, and that attempt says nothing, so it is retried.
    await expect(async () => {
      const p = await starPosition(page, 0);
      await page.mouse.move(p.x, p.y);
      await page.evaluate(() => {
        const c = document.querySelector("canvas")!;
        c.addEventListener("pointerdown", (e) => ((window as { pressAt?: number }).pressAt = e.timeStamp), { once: true });
        c.addEventListener("pointerup", (e) => ((window as { pressMs?: number }).pressMs = e.timeStamp - (window as { pressAt?: number }).pressAt!), { once: true });
      });
      await page.mouse.down();
      await page.waitForTimeout(200);
      await page.mouse.up();
      const pressMs = await page.evaluate(() => (window as { pressMs?: number }).pressMs!);
      expect(pressMs).toBeGreaterThan(180);
      expect(pressMs).toBeLessThan(240);
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("side-panel")).toBeVisible();
  });

  test("dragging grabs the sky, and a drag does not select a star", async ({ app: page }) => {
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
    // The star under the cursor followed it to the right, as on a map.
    await expect.poll(async () => (await starPosition(page, 0)).x - p.x).toBeGreaterThan(100);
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
    await expect.poll(async () => dist(await pose(page), home)).toBeLessThan(0.5);
  });

  test("selecting a goal flies the camera to it", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId("side-panel")).toBeVisible();
    const before = await pose(page);
    await expect
      .poll(
        async () => {
          const s = await starPosition(page, 0);
          return Math.hypot(s.x - 640, s.y - 400);
        },
        { timeout: 15_000 },
      )
      .toBeLessThan(4);
    // Selecting it again from up close moves in, never back.
    const near = await settled(page);
    expect(dist(near, before)).toBeGreaterThan(1);
    const q = await starPosition(page, 0);
    await page.mouse.click(q.x, q.y);
    await expect.poll(async () => dist(await pose(page), near)).toBeGreaterThan(1);
    const nearer = await pose(page);
    const moved = [0, 1, 2].map((k) => nearer.position[k]! - near.position[k]!);
    expect(dot(moved, near.forward)).toBeGreaterThan(0);
  });

  test("right next to a star, a click still opens the far goal under the pointer and flies up to it", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const star0 = await page.evaluate(() => window.__xgalaxy!.starWorld(0));
    const toStar0 = async () => {
      const at = (await pose(page)).position;
      return Math.hypot(at[0] - star0[0], at[1] - star0[1], at[2] - star0[2]);
    };
    const p = await starPosition(page, 0);
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId("side-panel")).toBeVisible();
    // Wait for the arrival itself: a stalled frame can look like a stopped camera
    // before the fly-to has begun, and the fly-to would then override the seat below.
    await expect.poll(toStar0, { timeout: 30_000 }).toBeLessThan(165);
    await settled(page);
    await page.getByTestId("close-panel").click();
    await expect(page.getByTestId("side-panel")).toBeHidden();
    // The slowest cruise, so a press held through a slow frame barely moves the camera.
    for (let i = 0; i < 12; i++) await page.keyboard.press("Minus");
    // Sit 5 units in front of star 0, facing it: it is then nearer the ray through
    // any pixel than a far star is to the ray through its own. The seat is set
    // directly, since steering there with W misses on a slow machine.
    const { forward } = await pose(page);
    const seat = [0, 1, 2].map((k) => star0[k]! - 5 * forward[k]!) as [number, number, number];
    await page.evaluate((s) => window.__xgalaxy!.seat(s), seat);
    await settled(page);
    expect(await toStar0()).toBeLessThan(15);

    // Turn toward the nearest other star in front by grabbing the sky (the sky
    // moves about three times as far as the cursor), keeping star 0 close by.
    const ahead = await page.evaluate(() => {
      const h = window.__xgalaxy!;
      let best: { x: number; y: number } | null = null;
      for (let r = 1; r < h.nGoals; r++) {
        const s = h.starScreen(r);
        if (s && (!best || Math.hypot(s.x - 640, s.y - 400) < Math.hypot(best.x - 640, best.y - 400))) best = s;
      }
      return best;
    });
    expect(ahead).not.toBeNull();
    const from = { x: 640, y: 400 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + (640 - ahead!.x) / 3, from.y + (400 - ahead!.y) / 3, { steps: 12 });
    await page.mouse.up();
    await settled(page);
    expect(await toStar0()).toBeLessThan(15);

    const target = await page.evaluate(() => {
      const h = window.__xgalaxy!;
      for (let r = 1; r < h.nGoals; r++) {
        const s = h.starScreen(r);
        if (s && s.x > 40 && s.x < 760 && s.y > 80 && s.y < 720) return { row: r, ...s };
      }
      return null;
    });
    expect(target).not.toBeNull();
    const { row } = target!;
    // Read the star's place right before each click: on a slow machine the
    // smoothed look can still be turning when the camera first seems to rest.
    await expect(async () => {
      const { x, y } = await starPosition(page, row);
      await page.mouse.move(x + 2, y, { steps: 2 });
      await page.mouse.click(x + 2, y);
      await expect(page.getByTestId("side-panel")).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    await expect.poll(() => new URL(page.url()).searchParams.get("goal")).toBe(FIXTURE.goalIds[row]);
    // A far goal is flown up to: the camera ends focusDistance (160) from it.
    const s = await page.evaluate((r) => window.__xgalaxy!.starWorld(r), row);
    const toTarget = async () => {
      const at = (await pose(page)).position;
      return Math.hypot(at[0] - s[0], at[1] - s[1], at[2] - s[2]);
    };
    await expect.poll(toTarget, { timeout: 30_000 }).toBeLessThan(165);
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

  test("takes focus when it opens, closes on Escape and gives focus back", async ({ app: page }) => {
    await page.goto("./");
    await waitForSky(page);
    const help = page.getByTestId("flight-help");
    await expect(help).toBeVisible();
    await expect(help).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(help).toBeHidden();
    await expect(page.getByTestId("help-toggle")).toBeFocused();
  });
});
