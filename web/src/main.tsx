/**
 * Entry point: loads the bundle and reports what it found.
 */
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BundleClient } from "./bundle/loader";
import { DATA_URL, SETTINGS } from "./settings";

function App() {
  const [status, setStatus] = useState("Loading the bundle…");
  useEffect(() => {
    new BundleClient(DATA_URL, { shardCacheSize: SETTINGS.bundle.shardCacheSize })
      .loadInitial()
      .then((b) => setStatus(`${b.manifest.n_goals} goals, ${b.meta.constellations.length} constellations`))
      .catch((e: unknown) => setStatus(`Could not load the bundle: ${String(e)}`));
  }, []);
  return (
    <main>
      <h1>xGalaxy</h1>
      <p>{status}</p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing from index.html");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
