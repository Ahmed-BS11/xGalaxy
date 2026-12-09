import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURE_BASE, FIXTURE_DIR, fixtureFetcher } from "../testing/fixtureBundle";
import { BundleClient, BundleError, decodeAttrs } from "./loader";
import { LruCache } from "./lru";
import { NOISE_CLUSTER, shardPath } from "./types";

const manifest = JSON.parse(readFileSync(path.join(FIXTURE_DIR, "manifest.json"), "utf8")) as {
  version: string;
  n_goals: number;
  goal_shard_size: number;
};

function client(shardCacheSize = 8) {
  const fetcher = fixtureFetcher();
  return { fetcher, bundle: new BundleClient(FIXTURE_BASE, { fetcher, shardCacheSize }) };
}

describe("BundleClient.loadInitial", () => {
  it("decodes the initial files of the fixture bundle", async () => {
    const { bundle } = client();
    const b = await bundle.loadInitial();
    const n = manifest.n_goals;
    expect(b.manifest.n_goals).toBe(n);
    expect(b.positions).toHaveLength(n * 3);
    expect(b.cluster).toHaveLength(n);
    expect(b.meta.goal_ids).toHaveLength(n);
    expect(Object.keys(b.neighbors.views).sort()).toEqual(["finish", "fused", "geometry", "semantic"]);
    expect(b.names.chips.length).toBeGreaterThan(0);
    // Every star lies within the radius, brightness and size are decoded to floats.
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(b.positions[3 * i]!, b.positions[3 * i + 1]!, b.positions[3 * i + 2]!);
      expect(r).toBeLessThanOrEqual(b.meta.radius + 1e-3);
      expect(b.brightness[i]).toBeGreaterThan(0);
      expect(b.brightness[i]).toBeLessThanOrEqual(1);
      expect(b.size[i]).toBeGreaterThanOrEqual(1);
    }
    // Cluster ids reference constellations (or the noise marker).
    const ids = new Set(b.meta.constellations.map((c) => c.id));
    for (const c of b.cluster) expect(c === NOISE_CLUSTER || ids.has(c)).toBe(true);
  });

  it("matches brightness to 1 - xG within the quantization step", async () => {
    const { bundle } = client();
    const b = await bundle.loadInitial();
    b.meta.goals.xg.forEach((xg, i) => {
      expect(Math.abs(b.brightness[i]! - Math.max(1 - xg, 0.05))).toBeLessThan(1 / 255 + 1e-3);
    });
  });

  it("fetches the manifest uncached and versions every other URL", async () => {
    const { bundle, fetcher } = client();
    await bundle.loadInitial();
    expect(fetcher.calls[0]).toBe(`${FIXTURE_BASE}manifest.json`);
    for (const url of fetcher.calls.slice(1)) expect(url).toMatch(new RegExp(`\\?v=${manifest.version}$`));
  });

  it("rejects a bundle built for another contract", async () => {
    const fetcher = async () => new Response(JSON.stringify({ contract: 999 }));
    await expect(new BundleClient(FIXTURE_BASE, { fetcher }).loadInitial()).rejects.toBeInstanceOf(BundleError);
  });
});

describe("goal shards", () => {
  it("loads each goal from its shard, fetching a shard once", async () => {
    const { bundle, fetcher } = client();
    for (let row = 0; row < manifest.n_goals; row++) {
      const goal = await bundle.goal(row);
      expect(goal.row).toBe(row);
      expect(goal.chain.at(-1)?.type).toBe("Shot");
      expect(goal.chain.at(-1)?.t).toBe(0);
    }
    const shardCalls = fetcher.calls.filter((u) => u.includes("goals/"));
    expect(shardCalls).toHaveLength(Math.ceil(manifest.n_goals / manifest.goal_shard_size));
  });

  it("deduplicates concurrent requests for one shard", async () => {
    const { bundle, fetcher } = client();
    await Promise.all([bundle.goal(0), bundle.goal(1), bundle.goal(2)]);
    expect(fetcher.calls.filter((u) => u.includes(shardPath(0)))).toHaveLength(1);
  });

  it("evicts the least recently used shard", async () => {
    const { bundle, fetcher } = client(1);
    await bundle.goal(0);
    await bundle.goal(manifest.goal_shard_size);
    expect(bundle.cachedShards()).toEqual([1]);
    await bundle.goal(0);
    expect(fetcher.calls.filter((u) => u.includes(shardPath(0)))).toHaveLength(2);
  });

  it("rejects rows outside the bundle", async () => {
    const { bundle } = client();
    await expect(bundle.goal(manifest.n_goals)).rejects.toBeInstanceOf(BundleError);
    await expect(bundle.goal(-1)).rejects.toBeInstanceOf(BundleError);
  });
});

describe("lazy files", () => {
  it("loads the search index with consistent shapes", async () => {
    const { bundle } = client();
    const s = await bundle.search();
    expect(s.dim).toBe(768);
    expect(s.vectors).toHaveLength(s.n * s.dim);
    expect(s.scales).toHaveLength(s.n);
    expect(s.rows).toHaveLength(s.n);
    // Dequantized rows are unit norm (quantization error aside).
    for (let j = 0; j < s.n; j++) {
      let sq = 0;
      for (let d = 0; d < s.dim; d++) sq += (s.vectors[j * s.dim + d]! * s.scales[j]!) ** 2;
      expect(Math.sqrt(sq)).toBeCloseTo(1, 1);
    }
  });

  it("indexes highlights by row", async () => {
    const { bundle } = client();
    const h = await bundle.highlights();
    expect(h.size).toBe(1);
    const [row, entry] = [...h.entries()][0]!;
    expect(entry.row).toBe(row);
    expect(entry.youtube_id).toBe("fixture-video-id");
    expect([entry.start_s, entry.end_s]).toEqual([30, 42]);
  });
});

describe("decodeAttrs", () => {
  it("splits the three blocks", () => {
    const n = 2;
    const buf = new ArrayBuffer(4 * n);
    new Uint16Array(buf, 0, n).set([7, NOISE_CLUSTER]);
    new Uint8Array(buf, 2 * n, n).set([255, 51]);
    new Uint8Array(buf, 3 * n, n).set([100, 150]);
    const a = decodeAttrs(buf, n);
    expect([...a.cluster]).toEqual([7, NOISE_CLUSTER]);
    expect(a.brightness[0]).toBe(1);
    expect(a.brightness[1]).toBeCloseTo(0.2);
    expect([...a.size]).toEqual([1, 1.5]);
  });
});

describe("LruCache", () => {
  it("keeps the most recently used entries", () => {
    const lru = new LruCache<string, number>(2);
    lru.set("a", 1);
    lru.set("b", 2);
    lru.get("a");
    lru.set("c", 3);
    expect(lru.keys()).toEqual(["a", "c"]);
    expect(lru.has("b")).toBe(false);
  });
});
