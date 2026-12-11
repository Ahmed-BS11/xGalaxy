/**
 * Marquee stars: goals from the biggest international and club competitions.
 *
 * Their stars are drawn larger and brighter so the famous goals are easy to find
 * in the sky. Size and brightness rather than a colour, because colour already
 * says which constellation a star belongs to.
 */
import type { InitialBundle } from "../bundle/loader";
import { SETTINGS } from "../settings";

export interface Marquee {
  /** Competition names as they appear in meta.vocab.competition. */
  competitions: readonly string[];
  /** Size multiplier; it stacks with the knockout and final multipliers already in the bundle. */
  size: number;
  /** Added to brightness (capped at 1). */
  brightness: number;
}

/** Per-star size and brightness with the marquee boost applied; the inputs are left untouched. */
export function marqueeBoost(
  bundle: Pick<InitialBundle, "brightness" | "size" | "meta">,
  m: Marquee = SETTINGS.stars.marquee,
): { size: Float32Array; brightness: Float32Array } {
  const size = Float32Array.from(bundle.size);
  const brightness = Float32Array.from(bundle.brightness);
  const vocab = bundle.meta.vocab.competition;
  const marquee = new Set(m.competitions.map((name) => vocab.indexOf(name)).filter((i) => i >= 0));
  if (marquee.size === 0) return { size, brightness };
  const competition = bundle.meta.goals.competition;
  for (let i = 0; i < size.length; i++) {
    if (!marquee.has(competition[i]!)) continue;
    size[i] = size[i]! * m.size;
    brightness[i] = Math.min(1, brightness[i]! + m.brightness);
  }
  return { size, brightness };
}
