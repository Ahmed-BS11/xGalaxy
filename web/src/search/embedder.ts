/**
 * The seam between search and the in-browser embedding model.
 *
 * The real embedder lazy-loads transformers.js (a separate chunk, never part
 * of the initial load) and the jina-v2 ONNX weights, which the browser caches.
 * Tests replace it by assigning `window.__XGALAXY_EMBEDDER__` before the page
 * loads, so e2e runs without downloading a model or touching the network.
 */
import { SEARCH_MODEL_DTYPE, SEARCH_MODEL_ID } from "../settings";

export interface Embedder {
  /** Unit-norm, mean-pooled sentence embedding. */
  embed(text: string): Promise<Float32Array>;
}

export interface LoadProgress {
  /** 0..1 over all model files whose size is known so far. */
  fraction: number;
  status: string;
}

declare global {
  interface Window {
    __XGALAXY_EMBEDDER__?: Embedder;
  }
}

interface FileProgress {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
}

let embedderPromise: Promise<Embedder> | null = null;

export function loadEmbedder(onProgress: (p: LoadProgress) => void): Promise<Embedder> {
  const stub = typeof window !== "undefined" ? window.__XGALAXY_EMBEDDER__ : undefined;
  if (stub) {
    onProgress({ fraction: 1, status: "ready" });
    return Promise.resolve(stub);
  }
  embedderPromise ??= createTransformersEmbedder(onProgress);
  embedderPromise.catch(() => {
    embedderPromise = null;
  });
  return embedderPromise;
}

async function createTransformersEmbedder(onProgress: (p: LoadProgress) => void): Promise<Embedder> {
  onProgress({ fraction: 0, status: "loading library" });
  const { pipeline } = await import("@huggingface/transformers");
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: FileProgress): void => {
    if (p.file && p.total) files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    onProgress({ fraction: total > 0 ? loaded / total : 0, status: p.status });
  };
  // WebGPU when the browser has a usable adapter (navigator.gpu alone is not enough:
  // headless and blocklisted GPUs expose it but return no adapter), else WASM.
  const device = (await hasWebGpuAdapter()) ? "webgpu" : "wasm";
  const make = (dev: "webgpu" | "wasm") =>
    pipeline("feature-extraction", SEARCH_MODEL_ID, { dtype: SEARCH_MODEL_DTYPE, device: dev, progress_callback });
  let extractor: Awaited<ReturnType<typeof make>>;
  try {
    extractor = await make(device);
    // Run once so a backend that loads but cannot execute fails here, not on the first query.
    await extractor("warm-up", { pooling: "mean", normalize: true });
  } catch (err) {
    if (device !== "webgpu") throw err;
    extractor = await make("wasm");
  }
  onProgress({ fraction: 1, status: "ready" });
  return {
    async embed(text: string): Promise<Float32Array> {
      const out = await extractor(text, { pooling: "mean", normalize: true });
      return Float32Array.from(out.data as ArrayLike<number>);
    },
  };
}

async function hasWebGpuAdapter(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}
