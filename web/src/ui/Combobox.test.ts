import { describe, expect, it } from "vitest";
import { fold } from "../search/matcher";
import { filterOptions } from "./Combobox";

const options = ["Czech Republic", "Ecuador", "England", "Senegal", "Côte d'Ivoire"];
const folded = options.map((o) => fold(o));

describe("filterOptions", () => {
  it("lists every option for empty text", () => {
    expect(filterOptions(options, folded, "  ")).toEqual([0, 1, 2, 3, 4]);
  });

  it("puts options starting with the text before those containing it, ignoring case and accents", () => {
    expect(filterOptions(options, folded, "EN")).toEqual([2, 3]);
    expect(filterOptions(options, folded, "cote")).toEqual([4]);
    expect(filterOptions(options, folded, "xyz")).toEqual([]);
  });
});
