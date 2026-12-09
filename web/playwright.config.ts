/**
 * End-to-end tests: the production build served by `vite preview`, reading the
 * committed fixture bundle (tests/fixtures/bundle) instead of public/data.
 */
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const CI = !!process.env.CI;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}/xGalaxy/`,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        // Headless runners have no GPU: WebGL runs on SwiftShader, which recent
        // Chromium only enables for WebGL behind this explicit opt-in.
        launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
      },
    },
  ],
  webServer: {
    command: `pnpm run build && pnpm exec vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/xGalaxy/`,
    reuseExistingServer: !CI,
    timeout: 180_000,
    env: { XGALAXY_DATA_DIR: "../tests/fixtures/bundle", VITE_BASE: "/xGalaxy/" },
  },
});
