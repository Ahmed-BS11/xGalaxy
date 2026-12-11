/**
 * Where the clip players live: the slots that want one (the hover card's media
 * box, the side panel's video box) and which player serves each.
 *
 * The players themselves are rendered once, outside both cards, and laid over
 * their slot's box (see ClipStage): re-parenting an iframe reloads it, moving a
 * fixed-position box over a new rectangle does not. That lets one warm player
 * per slot kind, started on an idle moment, serve goal after goal by switching
 * videos instead of loading a new player page each time. A slot claimed before
 * its warm player is ready gets a player of its own, created for that goal.
 * Kept free of React components so the bookkeeping is unit-tested on its own.
 */
import { create } from "zustand";
import type { Highlight } from "../bundle/types";

export type SlotKind = "hover" | "panel";

export interface ClipSlot {
  row: number;
  highlight: Highlight;
  /** The box the player is laid over. */
  el: HTMLElement;
  /** Served by the slot kind's warm player (decided once, when the slot is claimed). */
  viaWarm: boolean;
}

export interface StagedPlayer extends ClipSlot {
  /** Identity of the player (its React key). */
  id: string;
  kind: SlotKind;
  /** Whether the player shows its controls: only in the panel. */
  controls: boolean;
}

interface StageState {
  slots: Readonly<Record<SlotKind, ClipSlot | null>>;
  /** Rows whose player shows the goal (or was revealed anyway): the slot drops its loading state. */
  live: ReadonlySet<number>;
  /** Whether each kind's warm player has started up and can take a clip. */
  warmReady: Readonly<Record<SlotKind, boolean>>;
}

export const useClipStage = create<StageState>()(() => ({
  slots: { hover: null, panel: null },
  live: new Set<number>(),
  warmReady: { hover: false, panel: false },
}));

/** Claim a slot for a clip; it goes to the warm player if that one is ready now. */
export function claimSlot(kind: SlotKind, slot: Omit<ClipSlot, "viaWarm">): void {
  useClipStage.setState((s) => ({ slots: { ...s.slots, [kind]: { ...slot, viaWarm: s.warmReady[kind] } } }));
}

/** Free a slot, unless another box has claimed it since (a remount claims before the old one releases). */
export function releaseSlot(kind: SlotKind, el: HTMLElement): void {
  useClipStage.setState((s) => (s.slots[kind]?.el === el ? { slots: { ...s.slots, [kind]: null } } : s));
}

export function setWarmReady(kind: SlotKind, ready: boolean): void {
  useClipStage.setState((s) => (s.warmReady[kind] === ready ? s : { warmReady: { ...s.warmReady, [kind]: ready } }));
}

export function setClipLive(row: number, live: boolean): void {
  useClipStage.setState((s) => {
    if (s.live.has(row) === live) return s;
    const next = new Set(s.live);
    if (live) next.add(row);
    else next.delete(row);
    return { live: next };
  });
}

/**
 * The players created for one goal: one per slot that its warm player does not
 * serve, the panel's first, the hover card's unless it is the same goal.
 */
export function stagePlayers(slots: Readonly<Record<SlotKind, ClipSlot | null>>): StagedPlayer[] {
  const out: StagedPlayer[] = [];
  const add = (s: ClipSlot, kind: SlotKind) => {
    if (!s.viaWarm) out.push({ ...s, kind, id: `${kind}:${s.row}`, controls: kind === "panel" });
  };
  if (slots.panel) add(slots.panel, "panel");
  if (slots.hover && slots.hover.row !== slots.panel?.row) add(slots.hover, "hover");
  return out;
}

/**
 * Order players by when they first appeared, forgetting ids that are gone
 * (`seen` is updated in place). A player created later is always rendered after
 * the ones already there, so the DOM only ever appends or removes iframes and
 * never moves one, which would reload it.
 */
export function stableOrder(players: readonly StagedPlayer[], seen: Map<string, number>): StagedPlayer[] {
  for (const id of [...seen.keys()]) if (!players.some((p) => p.id === id)) seen.delete(id);
  let next = Math.max(0, ...seen.values()) + 1;
  for (const p of players) if (!seen.has(p.id)) seen.set(p.id, next++);
  return [...players].sort((a, b) => seen.get(a.id)! - seen.get(b.id)!);
}

/**
 * What the warm panel player should do: show the panel's clip when it serves
 * the panel; else, with `prebuffer`, load the goal resting in the hover card
 * (muted, hidden, paused at its start) so that a click on it plays at once;
 * else nothing.
 */
export function warmPanelTarget(
  slots: Readonly<Record<SlotKind, ClipSlot | null>>,
  prebuffer: boolean,
): { highlight: Highlight; show: boolean } | null {
  if (slots.panel) return slots.panel.viaWarm ? { highlight: slots.panel.highlight, show: true } : null;
  if (prebuffer && slots.hover) return { highlight: slots.hover.highlight, show: false };
  return null;
}
