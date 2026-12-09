/**
 * Test helper: a fetch stand-in that serves the committed fixture bundle from disk.
 *
 * Unit tests exercise the real loader against real exporter output without a
 * server or network; query strings (the `?v=` cache buster) are ignored.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Fetcher } from "../bundle/loader";

export const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../tests/fixtures/bundle",
);

export const FIXTURE_BASE = "https://bundle.test/data/";

export interface RecordingFetcher extends Fetcher {
  calls: string[];
}

export function fixtureFetcher(dir: string = FIXTURE_DIR): RecordingFetcher {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    const rel = url.slice(FIXTURE_BASE.length).split("?")[0] ?? "";
    try {
      const body = await readFile(path.join(dir, rel));
      return new Response(body, { status: 200 });
    } catch {
      return new Response(null, { status: 404 });
    }
  }) as RecordingFetcher;
  fetcher.calls = calls;
  return fetcher;
}
