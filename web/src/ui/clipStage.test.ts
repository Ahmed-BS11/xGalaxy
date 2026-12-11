// Which clip players exist for the hover and panel slots, and their DOM order.
import { beforeEach, describe, expect, it } from "vitest";
import type { Highlight } from "../bundle/types";
import { claimSlot, type ClipSlot, releaseSlot, setClipLive, stableOrder, stagePlayers, useClipStage } from "./clipStage";

const el = (name: string) => ({ name }) as unknown as HTMLElement;
const slot = (row: number, box = el(`box-${row}`)): ClipSlot => ({
  row,
  highlight: { row, goal_id: `g${row}`, youtube_id: `v${row}`, start_s: 10 } as Highlight,
  el: box,
});

describe("clip players", () => {
  it("plays the panel's goal and, for another goal, a hover preview", () => {
    expect(stagePlayers({ hover: null, panel: null }, true)).toEqual([]);
    const both = stagePlayers({ hover: slot(2), panel: slot(1) }, true);
    expect(both.map((p) => [p.id, p.kind, p.controls])).toEqual([
      ["1", "panel", true],
      ["2", "hover", true],
    ]);
  });

  it("hands the previewed goal's player to the panel: same id, so the same iframe", () => {
    const hover = stagePlayers({ hover: slot(3), panel: null }, true);
    const panel = stagePlayers({ hover: slot(3), panel: slot(3) }, true);
    expect(hover.map((p) => [p.id, p.kind])).toEqual([["3", "hover"]]);
    expect(panel.map((p) => [p.id, p.kind])).toEqual([["3", "panel"]]);
  });

  it("without the hand-off, gives each slot its own player and bare previews", () => {
    const hover = stagePlayers({ hover: slot(3), panel: null }, false);
    const panel = stagePlayers({ hover: null, panel: slot(3) }, false);
    expect(hover.map((p) => [p.id, p.controls])).toEqual([["hover:3", false]]);
    expect(panel.map((p) => [p.id, p.controls])).toEqual([["panel:3", true]]);
  });

  it("never reorders existing players, so no iframe is moved (and reloaded)", () => {
    const seen = new Map<string, number>();
    const rows = (s: ReturnType<typeof stagePlayers>) => stableOrder(s, seen).map((p) => p.row);
    // A panel goal, then a hover preview of another goal: the preview is appended.
    expect(rows(stagePlayers({ hover: null, panel: slot(1) }, true))).toEqual([1]);
    expect(rows(stagePlayers({ hover: slot(2), panel: slot(1) }, true))).toEqual([1, 2]);
    // Clicking the previewed star: the panel's old player goes, the preview stays put.
    expect(rows(stagePlayers({ hover: null, panel: slot(2) }, true))).toEqual([2]);
    // A new preview after that is appended after the panel player, though stagePlayers lists the panel first.
    expect(rows(stagePlayers({ hover: slot(5), panel: slot(2) }, true))).toEqual([2, 5]);
    expect(rows(stagePlayers({ hover: slot(5), panel: null }, true))).toEqual([5]);
    expect([...seen.keys()]).toEqual(["5"]);
  });
});

describe("clip stage store", () => {
  beforeEach(() => useClipStage.setState({ slots: { hover: null, panel: null }, live: new Set() }));

  it("releases a slot only for the box that holds it", () => {
    const a = el("a");
    const b = el("b");
    claimSlot("panel", slot(1, a));
    claimSlot("panel", slot(1, b));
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
