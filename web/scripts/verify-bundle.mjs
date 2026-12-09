#!/usr/bin/env node
/**
 * Integrity check of a data bundle before it is deployed.
 *
 * The deploy downloads the bundle as a release asset, so nothing in git vouches
 * for its content. This recomputes what `xgalaxy export` wrote into
 * manifest.json: every listed file must exist with the stated size and SHA-256,
 * no unlisted file may be present (a root README.md is allowed), and the
 * bundle version (the first 16 hex characters of the SHA-256 of the sorted
 * "path<TAB>sha256" lines) must match the manifest and, when given, the
 * expected version pinned in the repo.
 *
 * Usage: node scripts/verify-bundle.mjs <bundleDir> [expectedVersion]
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const MANIFEST = "manifest.json";
// Fixture bundles carry a README (every fixture folder documents itself).
const ALLOWED_EXTRA = new Set([MANIFEST, "README.md"]);

const [dirArg, expected] = process.argv.slice(2);
if (!dirArg) {
  console.error("usage: verify-bundle.mjs <bundleDir> [expectedVersion]");
  process.exit(2);
}
const dir = path.resolve(dirArg);
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function listFiles(root, rel = "") {
  return readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(root, child) : [child];
  });
}

const errors = [];
const manifestPath = path.join(dir, MANIFEST);
if (!existsSync(manifestPath)) {
  console.error(`no ${MANIFEST} in ${dir}`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const entries = [...manifest.initial, ...manifest.lazy];

for (const { path: rel, bytes, sha256: want } of entries) {
  const file = path.join(dir, rel);
  if (!existsSync(file) || !statSync(file).isFile()) {
    errors.push(`missing: ${rel}`);
    continue;
  }
  const buf = readFileSync(file);
  if (buf.length !== bytes) errors.push(`size: ${rel} is ${buf.length} bytes, manifest says ${bytes}`);
  if (sha256(buf) !== want) errors.push(`sha256: ${rel} does not match the manifest`);
}

const listed = new Set(entries.map((e) => e.path));
for (const rel of listFiles(dir)) {
  if (!ALLOWED_EXTRA.has(rel) && !listed.has(rel)) errors.push(`unlisted file: ${rel}`);
}

const versionSource = [...entries]
  .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  .map((e) => `${e.path}\t${e.sha256}\n`)
  .join("");
const version = sha256(Buffer.from(versionSource, "utf8")).slice(0, 16);
if (version !== manifest.version) errors.push(`version: content hashes to ${version}, manifest says ${manifest.version}`);
if (expected && manifest.version !== expected) {
  errors.push(`version: bundle is ${manifest.version}, the repo pins ${expected}`);
}

if (errors.length) {
  for (const e of errors) console.error(`bundle check failed: ${e}`);
  process.exit(1);
}
console.log(`bundle ${manifest.version}: ${entries.length + 1} files, ${manifest.n_goals} goals, all hashes match`);
