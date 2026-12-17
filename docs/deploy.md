# Deploying the site

The site is published to GitHub Pages by `.github/workflows/deploy.yml`. CI
calls it on main once the Python and web jobs pass. The web app builds in CI.
The data bundle does not: it comes from the full pipeline (StatsBomb data, LLM
descriptions, embeddings), so it is built locally and published as a release
asset. `web/data-release.json` pins the release that is deployed.

```
local pipeline ──► web/public/data/ ──► bundle-<version>.tar.gz ──► GitHub release data-<version>
                                                                          │
push to main ──► CI (python, web) ──► deploy: download ► verify ► build ► budget ► Pages
```

## One-time setup

1. **Pages source:** Settings → Pages → Build and deployment → Source: **GitHub Actions**.
   Pages needs a public repository on the free plan.
2. **First data release:** publish the bundle (next section).
3. **Switch the deploy on:** Settings → Secrets and variables → Actions → Variables →
   new repository variable `PAGES_DEPLOY` = `true`. Until it is set, CI skips the
   deploy job, so main stays green before Pages exists.
4. Run CI on main (Actions → CI → Run workflow) or push to main. The site is
   served at `https://<owner>.github.io/<repo>/`.
5. **Analytics (optional):** add a repository variable `GOATCOUNTER_CODE` set to a
   [GoatCounter](https://www.goatcounter.com) site code (the `<code>` in
   `https://<code>.goatcounter.com`), then run CI on main again. The deploy build adds
   GoatCounter's cookie-free counter to the page; with the variable unset, or in
   local and CI test builds, no analytics script is added.

## Publishing a data bundle

1. Build the bundle with the pipeline (`uv run xgalaxy all`, or `project` and
   `export` when only those changed). The export logs the bundle version, which
   is also `version` in `web/public/data/manifest.json`.
2. Check it, then pack it:

   ```sh
   cd web
   node scripts/verify-bundle.mjs public/data
   V=$(jq -r .version public/data/manifest.json)
   tar -czf "bundle-$V.tar.gz" -C public/data .
   ```

3. On GitHub: Releases → Draft a new release → tag `data-<version>` on main,
   title `Data <version>`, attach `bundle-<version>.tar.gz`, publish.
4. Pin it in `web/data-release.json` (`version`, `tag`, `asset`) and merge that
   change through a PR. The deploy after the merge publishes the new data.

## What the deploy checks

- `scripts/verify-bundle.mjs`: every file listed in `manifest.json` has the stated
  size and SHA-256, no unlisted file is present, and the version recomputed from
  the hashes matches both the manifest and `web/data-release.json`. A stale or
  corrupted asset fails the deploy before anything is published.
- `pnpm budget dist`: the built site plus the bundle's initial files stay within
  `export.initial_load_budget_mb` (transfer size).
- CI runs the same integrity check on the committed fixture bundle.
