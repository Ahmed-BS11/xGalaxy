/**
 * App shell: loads the bundle, then lays the DOM panels over the 3D sky.
 */
import { useEffect } from "react";
import { BundleClient } from "./bundle/loader";
import { DATA_URL, SETTINGS } from "./settings";
import { Galaxy } from "./scene/Galaxy";
import { toWorld } from "./scene/world";
import { FlightHud } from "./ui/FlightHud";
import { StatsOverlay } from "./scene/DevStats";
import { usePrefetchSemantic } from "./search/prefetch";
import { useLoadClips } from "./state/clips";
import { formatLink, parseLink } from "./state/deepLink";
import { useApp } from "./state/store";
import { ClipStage } from "./ui/ClipPreview";
import { ClipTour } from "./ui/ClipTour";
import { FiltersPanel } from "./ui/Filters";
import { HoverCard } from "./ui/HoverCard";
import { SearchBar } from "./ui/SearchBar";
import { SidePanel } from "./ui/SidePanel";
import { TechniqueDock } from "./ui/TechniqueDock";
import "./ui/splash.css";

const params = new URLSearchParams(window.location.search);
// Dev-only knobs: the stress layer and the stats overlay never ship to visitors by default.
const STRESS = import.meta.env.DEV ? Math.max(0, Number(params.get("stress") ?? 0) || 0) : 0;
const SHOW_STATS = import.meta.env.DEV || params.has("stats");

function useBundle(): void {
  const setBundle = useApp((s) => s.setBundle);
  const setLoadError = useApp((s) => s.setLoadError);
  useEffect(() => {
    const client = new BundleClient(DATA_URL, { shardCacheSize: SETTINGS.bundle.shardCacheSize });
    client
      .loadInitial()
      .then((loaded) => {
        const bundle = toWorld(loaded, SETTINGS.world.scale, SETTINGS.world.clusterPull);
        setBundle(client, bundle);
        const link = parseLink(window.location.search);
        if (link.goalId) {
          const row = bundle.meta.goal_ids.indexOf(link.goalId);
          if (row >= 0) {
            if (link.view) useApp.setState({ view: link.view, similar: true });
            useApp.getState().select(row);
          }
        }
      })
      .catch((e: unknown) => setLoadError(String(e)));
  }, [setBundle, setLoadError]);
}

function useLinkSync(): void {
  const bundle = useApp((s) => s.bundle);
  const selected = useApp((s) => s.selected);
  const view = useApp((s) => s.view);
  useEffect(() => {
    if (!bundle) return;
    const goalId = selected !== null ? (bundle.meta.goal_ids[selected] ?? null) : null;
    const q = formatLink(window.location.search, { goalId, view });
    if (q !== window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${q}`);
  }, [bundle, selected, view]);
}

export function App() {
  useBundle();
  useLinkSync();
  // After the initial load, not part of it: marks stars with a clip once it arrives.
  const client = useApp((s) => s.client);
  useLoadClips(client);
  // On an idle moment a few seconds in, on fast connections only: search then ranks by meaning without a wait.
  usePrefetchSemantic(client);
  const bundle = useApp((s) => s.bundle);
  const error = useApp((s) => s.loadError);
  const home = useApp((s) => s.home);

  if (error) {
    return (
      <main className="splash" role="alert">
        <h1 className="splash-name">
          <span className="brand-x">x</span>Galaxy
        </h1>
        <p className="splash-text">The star map could not be loaded.</p>
        <p className="splash-detail">{error}</p>
        <button type="button" className="splash-retry" onClick={() => window.location.reload()}>
          Try again
        </button>
      </main>
    );
  }
  if (!bundle) {
    return (
      <main className="splash" aria-busy="true">
        <h1 className="splash-name">
          <span className="brand-x">x</span>Galaxy
        </h1>
        <p className="splash-text">Charting the sky</p>
        <div className="splash-progress" role="progressbar" aria-label="Loading the star map" />
      </main>
    );
  }
  return (
    <main className="app" data-testid="app-ready">
      <Galaxy bundle={bundle} stress={STRESS} />
      <header className="topbar">
        <button type="button" className="brand" onClick={home} title="Back to the whole sky">
          <span className="brand-name">
            <span className="brand-x">x</span>Galaxy
          </span>
          <span className="brand-sub">
            {bundle.manifest.n_goals.toLocaleString()} goals · {bundle.meta.constellations.length} constellations
          </span>
        </button>
        <SearchBar bundle={bundle} />
      </header>
      {/* Before the filters in the DOM, so the open filters panel paints over the strip on phones. */}
      <TechniqueDock bundle={bundle} />
      <FiltersPanel bundle={bundle} />
      <ClipTour />
      <footer className="legend">
        Each star is a goal; the brighter it shines, the less likely it was (1 − xG).
        <span className="credit"> Data: StatsBomb open data.</span>
      </footer>
      <FlightHud />
      <HoverCard bundle={bundle} />
      <SidePanel bundle={bundle} />
      <ClipStage />
      {SHOW_STATS ? <StatsOverlay /> : null}
    </main>
  );
}
