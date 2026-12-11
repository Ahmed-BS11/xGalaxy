/**
 * A stand-in for the YouTube embed in e2e tests: requests to the player page are
 * answered with a tiny page that speaks the same postMessage protocol (the
 * "listening" handshake, infoDelivery updates, commands), so the warm players
 * can be driven offline. It records every command it receives in
 * `window.__commands` (its player state in `window.__state`), and plays
 * nothing: a load or play reports "playing" at once, at the clip start.
 */
import type { Locator, Page } from "@playwright/test";

const STUB = `<!doctype html><title>stub player</title><script>
const q = new URLSearchParams(location.search);
let vid = location.pathname.split("/").pop();
let t = Number(q.get("start") || 0);
let state = q.get("autoplay") === "1" ? 1 : 5;
window.__commands = [];
window.__state = state;
const report = () =>
  parent.postMessage(JSON.stringify({ event: "infoDelivery", info: { playerState: state, currentTime: t, videoData: { video_id: vid } }, id: 1, channel: "widget" }), "*");
addEventListener("message", (e) => {
  let m;
  try { m = JSON.parse(e.data); } catch { return; }
  if (m.event === "listening") return report();
  if (m.event !== "command") return;
  window.__commands.push({ func: m.func, args: m.args });
  if (m.func === "loadVideoById") { vid = m.args[0].videoId; t = m.args[0].startSeconds; state = 1; }
  else if (m.func === "seekTo") t = m.args[0];
  else if (m.func === "playVideo") state = 1;
  else if (m.func === "pauseVideo") state = 2;
  else return;
  window.__state = state;
  report();
});
</script>`;

export interface StubCommand {
  func: string;
  args: unknown[];
}

/** Serve the stub for every player page (registered after the fixture's catch-all abort, so it wins). */
export async function routeStubPlayer(page: Page): Promise<void> {
  await page.route("https://www.youtube-nocookie.com/embed/**", (route) => route.fulfill({ contentType: "text/html", body: STUB }));
}

/** The player state of a stub player inside `iframe` (1 playing, 2 paused, 5 cued). */
export async function stubState(iframe: Locator): Promise<number> {
  const frame = await (await iframe.elementHandle())!.contentFrame();
  return frame!.evaluate(() => (window as unknown as { __state: number }).__state);
}

/** The commands a stub player inside `iframe` has received so far. */
export async function stubCommands(iframe: Locator): Promise<StubCommand[]> {
  const frame = await (await iframe.elementHandle())!.contentFrame();
  return frame!.evaluate(() => (window as unknown as { __commands: StubCommand[] }).__commands);
}
