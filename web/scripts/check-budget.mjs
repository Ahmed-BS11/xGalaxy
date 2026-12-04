#!/usr/bin/env node
/**
 * Initial-load budget check for the built site.
 *
 * Sums what a first visit downloads before any lazy chunk: index.html, the
 * entry script and its static imports (modulepreload), the stylesheets, and the
 * bundle's initial files listed in manifest.json. The budget is
 * export.initial_load_budget_mb from configs/default.yaml (MB = 10^6 bytes),
 * applied to transfer size: JS, CSS, HTML and JSON are served gzip-compressed
 * by static hosts (GitHub Pages included), binary files as they are. Raw sizes
 * are printed alongside. Also fails if the search model runtime leaked into the
 * initial chunks, since transformers.js must stay a lazy chunk.
 *
 * Usage: node scripts/check-budget.mjs [distDir] [bundleDir]
 *   bundleDir defaults to $XGALAXY_DATA_DIR, then <distDir>/data.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(here, "..", "dist"));
const bundleDir = path.resolve(process.argv[3] ?? process.env.XGALAXY_DATA_DIR ?? path.join(dist, "data"));
const configPath = path.join(here, "..", "..", "configs", "default.yaml");

const match = readFileSync(configPath, "utf8").match(/^\s*initial_load_budget_mb:\s*([\d.]+)/m);
if (!match) throw new Error(`initial_load_budget_mb not found in ${configPath}`);
const budget = Number(match[1]) * 1e6;

const COMPRESSED = new Set([".js", ".css", ".html", ".json"]);
const rows = [];
function add(kind, file) {
  const buf = readFileSync(file);
  const transfer = COMPRESSED.has(path.extname(file)) ? gzipSync(buf).length : buf.length;
  rows.push({ kind, name: path.relative(path.dirname(dist), file), raw: buf.length, transfer, buf });
}

const html = readFileSync(path.join(dist, "index.html"), "utf8");
add("html", path.join(dist, "index.html"));
const base = (html.match(/<script[^>]+src="([^"]+)"/) ?? [])[1]?.replace(/assets\/.*$/, "") ?? "/";
const refs = [
  ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g),
].map((m) => m[1]);
for (const ref of new Set(refs)) add(ref.endsWith(".css") ? "css" : "js", path.join(dist, ref.slice(base.length)));

if (existsSync(path.join(bundleDir, "manifest.json"))) {
  const manifest = JSON.parse(readFileSync(path.join(bundleDir, "manifest.json"), "utf8"));
  add("data", path.join(bundleDir, "manifest.json"));
  for (const f of manifest.initial) add("data", path.join(bundleDir, f.path));
} else {
  console.warn(`no bundle at ${bundleDir}: data files not counted`);
}

const leaked = rows.filter((r) => r.kind === "js" && /onnxruntime|transformers\.js/i.test(r.buf.toString("utf8")));
const mb = (b) => (b / 1e6).toFixed(3).padStart(7);
const total = (k, key) => rows.filter((r) => !k || r.kind === k).reduce((a, r) => a + r[key], 0);
for (const r of rows) console.log(`${r.kind.padEnd(5)} ${mb(r.raw)} MB raw ${mb(r.transfer)} MB transfer  ${r.name}`);
for (const k of ["html", "js", "css", "data"]) {
  console.log(`${k.padEnd(5)} total ${mb(total(k, "raw"))} MB raw ${mb(total(k, "transfer"))} MB transfer`);
}
const transfer = total(null, "transfer");
console.log(`initial load: ${mb(total(null, "raw"))} MB raw, ${mb(transfer)} MB transfer; budget ${mb(budget)} MB`);
if (leaked.length > 0) {
  console.error(`search runtime found in initial chunks: ${leaked.map((r) => r.name).join(", ")}`);
  process.exit(1);
}
if (transfer >= budget) {
  console.error("initial load is over budget");
  process.exit(1);
}
