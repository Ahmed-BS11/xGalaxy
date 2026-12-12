import { describe, expect, it } from "vitest";
import type { InitialBundle } from "../bundle/loader";
import { marqueeBoost } from "./marquee";

describe("marquee stars", () => {
  const bundle = {
    size: Float32Array.from([1, 1.5, 1, 1.25]),
    brightness: Float32Array.from([0.5, 0.9, 0.5, 0.2]),
    meta: {
      vocab: { competition: ["La Liga", "FIFA World Cup", "Champions League"] },
      goals: { competition: [0, 1, 2, 0] },
    },
  } as unknown as InitialBundle;
  const m = { competitions: ["FIFA World Cup", "Champions League", "Not In This Bundle"], size: 1.4, brightness: 0.25 };

  it("enlarges and brightens goals from the marquee competitions only", () => {
    const { size, brightness } = marqueeBoost(bundle, m);
    // A final (1.5) from a marquee competition stacks to the biggest star.
    expect([...size].map((v) => +v.toFixed(4))).toEqual([1, 2.1, 1.4, 1.25]);
    expect([...brightness].map((v) => +v.toFixed(4))).toEqual([0.5, 1, 0.75, 0.2]);
    expect([...bundle.size]).toEqual([1, 1.5, 1, 1.25]);
  });

  it("changes nothing when no marquee competition is in the bundle", () => {
    const { size, brightness } = marqueeBoost(bundle, { ...m, competitions: ["Copa America"] });
    expect([...size]).toEqual([...bundle.size]);
    expect([...brightness]).toEqual([...bundle.brightness]);
  });
});
