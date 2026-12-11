// Which clip players exist for the hover and panel slots, their DOM order, and the warm panel player's target.
import { beforeEach, describe, expect, it } from "vitest";
import type { Highlight } from "../bundle/types";
import {
  claimSlot,
  type ClipSlot,
  releaseSlot,
  setClipLive,
  setWarmReady,
  stableOrder,
  stagePlayers,
  useClipStage,
  warmPanelTarget,
} from "./clipStage";

const el = (name: string) => ({ name }) as unknown as HTMLElement;
const slot = (row: number, viaWarm = false, box = el(`box-${row}`)): ClipSlot => ({
  row,
  highlight: { row, goal_id: `g${row}`, youtube_id: `v${row}`, start_s: 10 } as Highlight,
  el: box,
  viaWarm,
});

describe("players created per goal", () => {
  it("serves each slot its warm player does not, with controls only in the panel", () => {
    expect(stagePlayers({ hover: null, panel: null })).toEqual([]);
    const both = stagePlayers({ hover: slot(2), panel: slot(1) });
    expect(both.map((p) => [p.id, p.kind, p.controls])).toEqual([
      ["panel:1", "panel", true],
      ["hover:2", "hover", false],
    ]);
    expect(stagePlayers({ hover: slot(2, true), panel: slot(1) }).map((p) => p.id)).toEqual(["panel:1"]);
    expect(stagePlayers({ hover: slot(2, true), panel: slot(1, true) })).toEqual([]);
  });

  it("never reorders existing players, so no iframe is moved (and reloaded)", () => {
    const seen = new Map<string, number>();
    const ids = (s: ReturnType<typeof stagePlayers>) => stableOrder(s, seen).map((p) => p.id);
    expect(ids(stagePlayers({ hover: null, panel: slot(1) }))).toEqual(["panel:1"]);
    expect(ids(stagePlayers({ hover: slot(2), panel: slot(1) }))).toEqual(["panel:1", "hover:2"]);
    expect(ids(stagePlayers({ hover: null, panel: slot(2) }))).toEqual(["panel:2"]);
    // A new preview is appended after the panel player, though stagePlayers lists the panel first.
    expect(ids(stagePlayers({ hover: slot(5), panel: slot(2) }))).toEqual(["panel:2", "hover:5"]);
    expect(ids(stagePlayers({ hover: slot(5), panel: null }))).toEqual(["hover:5"]);
    expect([...seen.keys()]).toEqual(["hover:5"]);
  });
});

describe("warm panel player", () => {
  it("shows the panel's clip when it serves the panel", () => {
    const t = warmPanelTarget({ hover: slot(2, true), panel: slot(1, true) }, true);
    expect([t?.highlight.row, t?.show]).toEqual([1, true]);
  });

  it("stays out of a panel served by a player of its own", () => {
    expect(warmPanelTarget({ hover: slot(2, true), panel: slot(1, false) }, true)).toBeNull();
  });

  it("loads the previewed goal ahead of a click while the panel is closed", () => {
    const t = warmPanelTarget({ hover: slot(2, true), panel: null }, true);
    expect([t?.highlight.row, t?.show]).toEqual([2, false]);
    expect(warmPanelTarget({ hover: slot(2, true), panel: null }, false)).toBeNull();
    expect(warmPanelTarget({ hover: null, panel: null }, true)).toBeNull();
  });
});

describe("clip stage store", () => {
  beforeEach(() =>
    useClipStage.setState({ slots: { hover: null, panel: null }, live: new Set(), warmReady: { hover: false, panel: false } }),
  );

  it("hands a slot to the warm player only if it is ready when claimed", () => {
    claimSlot("panel", { row: 1, highlight: slot(1).highlight, el: el("a") });
    expect(useClipStage.getState().slots.panel?.viaWarm).toBe(false);
    setWarmReady("panel", true);
    // The open goal keeps its own player; the next one goes to the warm player.
    expect(useClipStage.getState().slots.panel?.viaWarm).toBe(false);
    claimSlot("panel", { row: 2, highlight: slot(2).highlight, el: el("b") });
    expect(useClipStage.getState().slots.panel?.viaWarm).toBe(true);
    expect(useClipStage.getState().warmReady.hover).toBe(false);
  });

  it("releases a slot only for the box that holds it", () => {
    const a = el("a");
    const b = el("b");
    claimSlot("panel", { row: 1, highlight: slot(1).highlight, el: a });
    claimSlot("panel", { row: 1, highlight: slot(1).highlight, el: b });
    releaseSlot("panel", a);
    expect(useClipStage.getState().slots.panel?.el).toBe(b);
    releaseSlot("panel", b);
    expect(useClipStage.getState().slots.panel).toBeNull();
  });

  it("tracks which players are live", () => {
    setClipLive(4, true);
    expect(useClipStage.getState().live.has(4)).toBe(true);
    const before = useClipStage.getState();
    setClipLive(4, true);
    expect(useClipStage.getState()).toBe(before);
    setClipLive(4, false);
    expect(useClipStage.getState().live.size).toBe(0);
  });
});
