import { describe, expect, it } from "vitest";
import { formatLink, parseLink } from "./deepLink";

describe("deep links", () => {
  it("parses goal and view, ignoring unknown views", () => {
    expect(parseLink("?goal=abc&view=semantic")).toEqual({ goalId: "abc", view: "semantic" });
    expect(parseLink("?goal=abc&view=bogus")).toEqual({ goalId: "abc", view: null });
    expect(parseLink("")).toEqual({ goalId: null, view: null });
  });

  it("round-trips and keeps other parameters", () => {
    const q = formatLink("?stats=1&goal=old", { goalId: "abc", view: "fused" });
    expect(q).toBe("?stats=1&goal=abc&view=fused");
    expect(parseLink(q)).toEqual({ goalId: "abc", view: "fused" });
    expect(formatLink("?goal=abc&view=fused", { goalId: null, view: "fused" })).toBe("");
  });
});
