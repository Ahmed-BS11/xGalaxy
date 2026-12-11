/**
 * Where the clip players live: the slots that want one (the hover card's media
 * box, the side panel's video box) and which players exist for them.
 *
 * The players themselves are rendered once, outside both cards, and laid over
 * their slot (see ClipStage). A click on a star whose preview is already playing
 * then moves that same player into the panel instead of discarding it and
 * loading a second one: re-parenting an iframe in the DOM reloads it, moving a
 * fixed-position box over a new rectangle does not. Kept free of React
 * components so the player bookkeeping is unit-tested on its own.
 */
import { create } from "zustand";
import type { Highlight } from "../bundle/types";

export type SlotKind = "hover" | "panel";

export interface ClipSlot {
  row: number;
  highlight: Highlight;
  /** The box the player is laid over. */
  el: HTMLElement;
}

export interface StagedPlayer extends ClipSlot {
  /** Identity of the player (its React key): the same id across a change of slot keeps the same iframe. */
  id: string;
  kind: SlotKind;
  /** Whether the player shows its controls; fixed for its lifetime, since changing it reloads the player. */
  controls: boolean;
}

interface StageState {
  slots: Readonly<Record<SlotKind, ClipSlot | null>>;
  /** Rows whose player shows the goal (or was revealed anyway): the slot drops its loading state. */
  live: ReadonlySet<number>;
}

export const useClipStage = create<StageState>()(() => ({ slots: { hover: null, panel: null }, live: new Set<number>() }));

export function claimSlot(kind: SlotKind, slot: ClipSlot): void {
  useClipStage.setState((s) => ({ slots: { ...s.slots, [kind]: slot } }));
}

/** Free a slot, unless another box has claimed it since (a remount claims before the old one releases). */
export function releaseSlot(kind: SlotKind, el: HTMLElement): void {
  useClipStage.setState((s) => (s.slots[kind]?.el === el ? { slots: { ...s.slots, [kind]: null } } : s));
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
 * The players the slots call for: the panel's, and the hover card's unless it is
 * the same goal.
 *
 * With `handOff`, a player is identified by its row alone, so when the goal
 * previewed in the hover card is opened in the panel the same player changes
 * slot; it then needs its controls from the start, since the panel shows them.
 * Without it, each slot has its own player and only the panel's has controls.
 */
export function stagePlayers(slots: Readonly<Record<SlotKind, ClipSlot | null>>, handOff: boolean): StagedPlayer[] {
  const out: StagedPlayer[] = [];
  const add = (s: ClipSlot, kind: SlotKind) =>
    out.push({ ...s, kind, id: handOff ? String(s.row) : `${kind}:${s.row}`, controls: handOff || kind === "panel" });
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
