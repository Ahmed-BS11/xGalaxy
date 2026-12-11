/**
 * Shared e2e setup: no network beyond the local preview server, a stub
 * embedder in place of the transformers.js model, and helpers to reach stars.
 */
import { expect, test as base, type Page } from "@playwright/test";

/** Dimension of the fixture search vectors (jina-v2 width). */
const DIM = 768;

/** localStorage flag of the flight controls overlay (src/ui/FlightHud.tsx). */
export const HELP_SEEN_KEY = "xgalaxy.flightHelpSeen";

export const test = base.extend<{ app: Page; firstVisit: boolean; warmPlayers: boolean }>({
  // Most tests start as a returning visitor, so the controls overlay is closed.
  firstVisit: [false, { option: true }],
  // Warm clip players off unless a test needs them: with YouTube unreachable they
  // never start, and two extra frames per page slow the timing-sensitive tests
  // when many run in parallel on software WebGL.
  warmPlayers: [false, { option: true }],
  app: async ({ page, firstVisit, warmPlayers }, use) => {
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.hostname === "localhost" ? route.continue() : route.abort();
    });
    await page.addInitScript((dim: number) => {
      // Deterministic unit vector: the search path runs end to end without a model.
      const v = new Float32Array(dim).fill(1 / Math.sqrt(dim));
      (window as unknown as { __XGALAXY_EMBEDDER__: unknown }).__XGALAXY_EMBEDDER__ = {
        embed: async () => v,
      };
    }, DIM);
    if (!warmPlayers) {
      await page.addInitScript(() => {
        (window as unknown as { __XGALAXY_WARM_PLAYERS__: boolean }).__XGALAXY_WARM_PLAYERS__ = false;
      });
    }
    if (!firstVisit) {
      await page.addInitScript((key: string) => window.localStorage.setItem(key, "1"), HELP_SEEN_KEY);
    }
    await use(page);
  },
});

export { expect };

export async function waitForSky(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__xgalaxy?.ready === true);
  // Let the first frames render so the camera matrices used for projection are current.
  await page.waitForTimeout(300);
}

export async function starPosition(page: Page, row: number): Promise<{ x: number; y: number }> {
  const p = await page.evaluate((r) => window.__xgalaxy!.starScreen(r), row);
  if (!p) throw new Error(`star ${row} is behind the camera`);
  return p;
}

/** Fixture rows and the names the bundle gives them (see tests/fixtures/bundle/meta.json). */
export const FIXTURE = {
  nGoals: 7,
  row0Player: "Lukáš Provod",
  highlightRow: 5,
  highlightGoalId: "6605af47-8d44-4f52-9b8d-65598a9c0ef1",
  goalIds: [
    "743de80e-6081-4bee-be14-71cb9eb6cca4",
    "7f414cf8-690c-4ce8-bdb4-7de35ddbd88b",
    "e800e0bb-7fe2-4b0b-a284-d79772a9e828",
    "fe08733c-664e-444f-9053-4753f4d98076",
    "65f09c85-eca7-4338-976d-176a04b217dd",
    "6605af47-8d44-4f52-9b8d-65598a9c0ef1",
    "a221a567-b43e-45d6-97f2-07b1cab75d21",
  ],
};
