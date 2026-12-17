/// <reference types="vitest/config" />
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import type { Connect, Plugin } from "vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages serves a project site under /<repo>/; VITE_BASE=/ suits a local root.
const base = process.env.VITE_BASE ?? "/xGalaxy/";

const MIME: Record<string, string> = {
  ".json": "application/json",
  ".bin": "application/octet-stream",
};

/**
 * Serve a bundle directory at `${base}data/` from the dev and preview servers.
 *
 * Set XGALAXY_DATA_DIR (e.g. the committed fixture bundle) to test a build
 * against a bundle that is not in public/data/ without copying it there.
 */
function serveBundleDir(dir: string | undefined): Plugin {
  const prefix = `${base}data/`;
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    if (!dir || !req.url?.startsWith(prefix)) return next();
    const rel = decodeURIComponent(req.url.slice(prefix.length).split("?")[0] ?? "");
    const root = path.resolve(dir);
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader("Content-Type", MIME[path.extname(file)] ?? "application/octet-stream");
    createReadStream(file).pipe(res);
  };
  return {
    name: "xgalaxy-serve-bundle-dir",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

/**
 * Add GoatCounter page analytics to production builds when GOATCOUNTER_CODE is set.
 *
 * The site code comes from the deploy environment, not the source, so a fork or a
 * local build ships without analytics. GoatCounter sets no cookies, so the page
 * needs no consent banner; its script loads async from its own host and stays out
 * of the initial-load budget. Dev, preview and test builds never set the code.
 */
function goatCounter(code: string | undefined): Plugin {
  if (code && !/^[a-z0-9-]+$/.test(code)) throw new Error(`GOATCOUNTER_CODE is not a site code: ${code}`);
  return {
    name: "xgalaxy-goatcounter",
    apply: "build",
    transformIndexHtml: () =>
      code
        ? [
            {
              tag: "script",
              attrs: { "data-goatcounter": `https://${code}.goatcounter.com/count`, async: true, src: "https://gc.zgo.at/count.js" },
              injectTo: "head",
            },
          ]
        : [],
  };
}

export default defineConfig({
  base,
  plugins: [react(), serveBundleDir(process.env.XGALAXY_DATA_DIR), goatCounter(process.env.GOATCOUNTER_CODE)],
  build: {
    // three.js alone is ~700 kB minified; the budget script checks the real total.
    chunkSizeWarningLimit: 1500,
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
